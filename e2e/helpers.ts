import { expect, type APIRequestContext, type APIResponse, type Browser, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { confirmSignupCode, harnessEnv } from "./harness-env";

export { enterSignupCode, harnessEnv, signupCode } from "./harness-env";

/**
 * What every flow spec starts from: accounts, teams, sign-in. One copy, so a
 * spec reads as the flow it walks. Everything runs against the backend preview
 * harness (prepix-backend scripts/workspaces-preview.cjs); the addresses come
 * from the environment only (harness-env.ts).
 */
export const api = harnessEnv("B2B_E2E_API_URL");
/** A directory with cut-v1.mp4, cut-v2.mp4 (6 s) and long-cut.mp4 (10 s). */
export const media = process.env.B2B_E2E_MEDIA_DIR ?? "";
export const password = "LocalPreview123";
export type Account = { email: string; id: string; label: string; headers: { Authorization: string } };

/** The `data` of an API reply. */
export const json = async (r: Promise<APIResponse> | APIResponse) => (await (await r).json()).data;

/** A registered account. `verified: false` leaves the sign-up code unanswered. */
export async function account(request: APIRequestContext, label: string, options: { verified?: boolean } = {}): Promise<Account> {
  const email = `${label}-${randomUUID()}@example.test`;
  expect((await request.post(`${api}/v2/auth/register`, { data: { email, password, username: label } })).status()).toBe(201);
  const session = await json(request.post(`${api}/v2/auth/email/login`, { data: { email, password } }));
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  if (options.verified !== false) await confirmSignupCode(request, api, email, headers);
  return { email, id: session.user.id as string, label, headers };
}

/** Sign in on this page and land on `path`. */
export async function login(page: Page, user: { email: string }, path: string) {
  await page.goto(`/login?locale=ko&returnTo=${encodeURIComponent(path)}`);
  await page.getByLabel("이메일", { exact: true }).fill(user.email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

/** A second person: their own browser context, signed in at `path`. */
export async function open(browser: Browser, user: { email: string }, path: string) {
  const context = await browser.newContext({ locale: "ko-KR" });
  const page = await context.newPage();
  await login(page, user, path);
  return { page, close: () => context.close() };
}

/** Runs a backend fixture script (prepix-backend backend/scripts) against the test database. */
export function fixture(script: string, input: object) {
  expect(process.env.WORKSPACES_TEST_DATABASE_URL).toBeTruthy();
  return execFileSync(
    process.execPath,
    [resolve(process.env.B2B_E2E_FIXTURE_DIR ?? "../prepix-backend/backend/scripts", script), JSON.stringify(input)],
    { timeout: 30_000, encoding: "utf8" },
  );
}

/** A team that has not paid yet. */
export async function team(request: APIRequestContext, owner: Account, name = `팀 ${randomUUID().slice(0, 6)}`) {
  const created = await request.post(`${api}/v2/workspaces`, { headers: owner.headers, data: { name, requestKey: randomUUID() } });
  expect(created.status(), await created.text()).toBe(201);
  return (await created.json()).data.workspace.id as string;
}

/**
 * A team enrolled in Business but not paid for: what `team()` gives in the
 * default harness mode, which makes plain teams.
 */
export async function enrolledTeam(request: APIRequestContext, owner: Account, name?: string) {
  const id = await team(request, owner, name);
  const enrolled = await request.post(`${api}/v2/workspaces/${id}/b2b/enroll`, {
    headers: owner.headers,
    data: { revision: 0, requestKey: randomUUID(), reason: "e2e" },
  });
  expect(enrolled.status(), await enrolled.text()).toBe(201);
  return id;
}

/** A team with its first month bought (no card: the fixture applies the period). */
export async function paidTeam(request: APIRequestContext, owner: Account, name?: string) {
  const id = await team(request, owner, name);
  fixture("b2b-paid-test-fixture.cjs", { workspaceId: id, action: "purchase", target: "initial" });
  return id;
}

/** Puts `user` on the team as an editor, without the invitation mail. */
export function join(teamId: string, user: Account) {
  fixture("b2b-test-fixture.cjs", { workspaceId: teamId, action: "join", userId: user.id });
}

// Local harnesses that share one database share its invitation queue, so a
// queued invitation can be delivered into any of their mailboxes.
const mailboxes = (process.env.B2B_E2E_MAILBOXES ?? `${api}/__test/mail`).split(",");
const allMail = async (request: APIRequestContext) =>
  (await Promise.all(mailboxes.map((url) => request.get(url).then((r) => r.json()).catch(() => [])))).flat() as { to: string; inviteUrl?: string }[];

/** The newest invitation link mailed to `email` (a b2b invitation; pass `known` to skip earlier ones). */
export async function invitationLink(request: APIRequestContext, email: string, known = new Set<string | undefined>()) {
  let url = "";
  await expect
    .poll(async () => {
      url = (await allMail(request)).findLast((m) => m.to === email && m.inviteUrl?.includes("/b2b-invitations/") && !known.has(m.inviteUrl))?.inviteUrl ?? "";
      return url;
    }, { timeout: 30_000 })
    .toBeTruthy();
  return url;
}

/**
 * Invites `user` and accepts for them, all by API: for the people a flow needs
 * in place before it starts. `projectId: null` is a team-only invitation.
 */
export async function invite(
  request: APIRequestContext,
  by: Account,
  teamId: string,
  projectId: string | null,
  user: Account,
  kind: "internal" | "external",
  role: "producer" | "reviewer",
) {
  const known = new Set((await allMail(request)).map((m) => m.inviteUrl));
  const sent = await request.post(`${api}/v2/workspaces/${teamId}/b2b/invitations`, {
    headers: by.headers,
    data: {
      requestKey: randomUUID(),
      email: user.email,
      kind,
      teamRole: role === "reviewer" ? "reviewer" : "editor",
      ...(projectId ? { projectId, projectRole: role, canDownload: false } : {}),
    },
  });
  expect(sent.status(), await sent.text()).toBe(201);
  const token = new URL(await invitationLink(request, user.email, known)).pathname.split("/").at(-1);
  expect((await request.post(`${api}/v2/b2b/invitations/${token}/accept`, { headers: user.headers })).status()).toBe(201);
}

/**
 * Stores a media file in a project the way the app does — through the API
 * (the web has no upload since 2026-10-12). `newVersionOf` names an earlier
 * file of the project; returns the upload id.
 */
export async function upload(
  request: APIRequestContext,
  user: Account,
  team: string,
  projectId: string,
  name: string,
  options: { newVersionOf?: string; kind?: "original" | "output" } = {},
) {
  const root = `${api}/v2/workspaces/${team}/b2b/projects/${projectId}`;
  const content = await readFile(resolve(media, name));
  let existingAssetId: string | undefined;
  if (options.newVersionOf) {
    const versions = (await json(request.get(`${root}/files`, { headers: user.headers }))).versions as { name: string; assetId: string }[];
    existingAssetId = versions.find((v) => v.name === options.newVersionOf)?.assetId;
    expect(existingAssetId, `no file named ${options.newVersionOf}`).toBeTruthy();
  }
  const begin = await request.post(`${root}/uploads`, {
    headers: user.headers,
    data: {
      requestKey: randomUUID(),
      name,
      kind: options.kind ?? "original",
      size: content.length,
      sha256: createHash("sha256").update(content).digest("hex"),
      scope: "uploader_and_steward",
      ...(existingAssetId ? { existingAssetId } : {}),
    },
  });
  expect(begin.status(), await begin.text()).toBe(201);
  const stored = (await begin.json()).data.upload as { id: string; partSize: number };
  for (let offset = 0, number = 1; offset < content.length; offset += stored.partSize, number++) {
    const part = content.subarray(offset, offset + stored.partSize);
    const signed = await request.post(`${root}/uploads/${stored.id}/parts`, {
      headers: user.headers,
      data: { number, checksum: createHash("sha256").update(part).digest("base64") },
    });
    expect(signed.status(), await signed.text()).toBe(201);
    const target = (await signed.json()).data as { url: string; headers: Record<string, string> };
    expect((await request.put(target.url, { headers: target.headers, data: part })).status()).toBe(200);
  }
  const done = await request.post(`${root}/uploads/${stored.id}/complete`, { headers: user.headers, data: {} });
  expect(done.status(), await done.text()).toBe(201);
  return stored.id;
}
export async function videoReady(page: Page) {
  await expect
    .poll(
      () =>
        page
          .locator("video")
          .evaluate((v: HTMLVideoElement) => v.readyState)
          .catch(() => 0),
      { timeout: 120_000 },
    )
    .toBeGreaterThanOrEqual(2);
}

/** A titled card on the plan page. */
export const section = (page: Page, title: string) =>
  page.locator("section", { has: page.getByRole("heading", { name: title, exact: true }) });

/** Business details for invoices, valid for the harness. */
export const buyer = {
  businessName: "로컬 결제 주식회사",
  businessRegistrationNumber: "1234567890",
  representative: "로컬 대표",
  address: "서울 로컬구 1",
  receiptEmail: "invoice@example.test",
  contactName: "로컬 담당",
  contactPhone: "010-1234-5678",
};
