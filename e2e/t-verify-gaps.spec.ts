import { test, expect, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { account, fixture, open, upload, videoReady, json, password, type Account } from "./b2b-review-helpers";

/**
 * Lane T verification gaps, against a LOCAL stack (API + DB + web).
 *   F02  switching space writes no rows
 *   F09  최근 삭제한 파일 shows the KST day the restore window ends (trashedAt + 30 days)
 *   FL12 a web review never asks for the original, only the review copy
 *   FL01 a reload in the middle of login keeps the original destination
 *
 * Every endpoint comes from env and the file refuses to load without them, so it can
 * never hit a stack it was not pointed at (no port defaults):
 *   B2B_E2E_WEB_URL, B2B_E2E_API_URL, WORKSPACES_TEST_DATABASE_URL, B2B_E2E_MEDIA_DIR
 *   (a directory holding cut-v1.mp4, a short clip), B2B_E2E_FIXTURE_DIR (backend scripts/).
 */
function need(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required (see the header of e2e/t-verify-gaps.spec.ts)`);
  return v;
}
const web = need("B2B_E2E_WEB_URL").replace(/\/+$/, "");
const api = need("B2B_E2E_API_URL").replace(/\/+$/, "");
const dbUrl = need("WORKSPACES_TEST_DATABASE_URL");
need("B2B_E2E_MEDIA_DIR");
need("B2B_E2E_FIXTURE_DIR");
for (const u of [web, api, dbUrl]) if (!/(127\.0\.0\.1|localhost)/.test(u)) throw new Error("local stack only");

async function team(request: Parameters<typeof account>[0], owner: Account, name: string, paid = false) {
  const id = (await json(request.post(`${api}/v2/workspaces`, { headers: owner.headers, data: { name, requestKey: randomUUID() } }))).workspace.id as string;
  if (paid) fixture("b2b-paid-test-fixture.cjs", { workspaceId: id, action: "purchase", target: "initial" });
  return id;
}

async function lead(request: Parameters<typeof account>[0], label: string) {
  const owner = await account(request, `${label}-owner`);
  const leader = await account(request, `${label}-lead`);
  const teamId = await team(request, owner, `${label} ${randomUUID().slice(0, 6)}`, true);
  fixture("b2b-test-fixture.cjs", { workspaceId: teamId, action: "join", userId: leader.id });
  const project = (await json(request.post(`${api}/v2/workspaces/${teamId}/b2b/projects`, { headers: leader.headers, data: { requestKey: randomUUID(), name: "T 프로젝트" } }))).project.id as string;
  return { owner, leader, teamId, project };
}

/** What the trash screen prints for an ISO instant, worked out here by hand (UTC+9), not by the app. */
function kst(iso: string) {
  const d = new Date(Date.parse(iso) + 9 * 3_600_000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() };
}

function wav(size: number) {
  const value = Buffer.alloc(size, 17);
  value.write("RIFF", 0);
  value.writeUInt32LE(size - 8, 4);
  value.write("WAVEfmt ", 8);
  value.writeUInt32LE(16, 16);
  value.writeUInt16LE(1, 20);
  value.writeUInt16LE(1, 22);
  value.writeUInt32LE(8000, 24);
  value.writeUInt32LE(16000, 28);
  value.writeUInt16LE(2, 32);
  value.writeUInt16LE(16, 34);
  value.write("data", 36);
  value.writeUInt32LE(size - 44, 40);
  return value;
}

/** An original owned by `user` (the steward) under `root`, uploaded through the real transfer flow. */
async function storedOriginal(request: Parameters<typeof account>[0], user: Account, root: string, name: string) {
  const content = wav(32044);
  const begin = await request.post(`${root}/uploads`, { headers: user.headers, data: { requestKey: randomUUID(), name, kind: "original", size: content.length, sha256: createHash("sha256").update(content).digest("hex"), scope: "uploader_and_steward" } });
  expect(begin.status(), await begin.text()).toBe(201);
  const upload = (await begin.json()).data.upload as { id: string; partSize: number; versionId: string };
  for (let offset = 0, number = 1; offset < content.length; offset += upload.partSize, number++) {
    const part = content.subarray(offset, offset + upload.partSize);
    const signed = await request.post(`${root}/uploads/${upload.id}/parts`, { headers: user.headers, data: { number, checksum: createHash("sha256").update(part).digest("base64") } });
    expect(signed.status(), await signed.text()).toBe(201);
    const target = (await signed.json()).data;
    expect((await request.put(target.url, { headers: target.headers, data: part })).status()).toBe(200);
  }
  expect((await request.post(`${root}/uploads/${upload.id}/complete`, { headers: user.headers, data: {} })).status()).toBe(201);
  await expect.poll(async () => (await json(request.get(`${root}/uploads/${upload.id}`, { headers: user.headers }))).upload.state, { timeout: 30_000 }).toBe("ready");
  return upload.versionId;
}

// The library screen was retired on 2026-10-08: a deleted file now waits in its
// project's 최근 삭제한 파일, which names the day (no time, design system §1).
test("F09: 최근 삭제한 파일 shows the KST day the 30-day restore window ends", async ({ browser, request }) => {
  test.setTimeout(300_000);
  const { leader, teamId, project } = await lead(request, "f09");
  const lib = `${api}/v2/workspaces/${teamId}/b2b`;
  const root = `${lib}/projects/${project}`;
  const versionId = await storedOriginal(request, leader, root, "restore-deadline.wav");
  const version = ((await json(request.get(`${root}/files`, { headers: leader.headers }))).versions as { id: string; assetRevision: number; referenceRevision: number }[]).find((v) => v.id === versionId)!;
  // As 삭제 does it: take the file out of the project, then into the trash.
  const unlinked = await request.post(`${root}/files/${versionId}/unlink`, { headers: leader.headers, data: { requestKey: randomUUID(), revision: version.referenceRevision, reason: "삭제 시험" } });
  expect(unlinked.status(), await unlinked.text()).toBe(201);
  const trashed = await request.post(`${lib}/file-trash`, { headers: leader.headers, data: { requestKey: randomUUID(), versionId, revision: version.assetRevision, reason: "삭제 시험", fromLibrary: true, sourceProjectId: project } });
  expect(trashed.status(), await trashed.text()).toBe(201);
  const listed = (await json(request.get(`${lib}/file-trash`, { headers: leader.headers }))).entries as { restoreUntil: string; trashedAt: string; version: { id: string } }[];
  const row = listed.find((e) => e.version.id === versionId)!;
  expect(Date.parse(row.restoreUntil) - Date.parse(row.trashedAt)).toBe(30 * 86_400_000);
  const want = kst(row.restoreUntil);
  const L = await open(browser, leader, `/dashboard/workspaces/${teamId}/projects/${project}/files`);
  await L.page.getByRole("button", { name: /^최근 삭제한 파일/ }).click();
  const shown = L.page.getByRole("list", { name: "최근 삭제한 파일" }).getByRole("listitem").filter({ hasText: "restore-deadline.wav" });
  await expect(shown).toContainText(`${want.m}월 ${want.d}일까지 복원할 수 있습니다`);
  await L.close();
});

test("FL01: a deep link opened logged out, reloaded in the middle of login, still lands on the destination", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const { leader, teamId } = await lead(request, "fl01");
  const destination = `/dashboard/workspaces/${teamId}/members`;
  const context = await browser.newContext({ locale: "ko-KR" });
  const page: Page = await context.newPage();
  await page.goto(`${web}${destination}`);
  await expect(page).toHaveURL(/\/login/);
  const returnTo = () => new URL(page.url()).searchParams.get("returnTo");
  expect(returnTo()).toBe(destination);
  await page.getByLabel("이메일", { exact: true }).fill(leader.email);
  await page.reload();
  await expect(page).toHaveURL(/\/login/);
  expect(returnTo(), "the destination survives a reload mid-login").toBe(destination);
  // A wrong password, then another reload, then the right one.
  await page.getByLabel("이메일", { exact: true }).fill(leader.email);
  await page.getByLabel("비밀번호", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.reload();
  expect(returnTo()).toBe(destination);
  await page.getByLabel("이메일", { exact: true }).fill(leader.email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(destination.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await context.close();
});
