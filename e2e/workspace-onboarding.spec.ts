import { test, expect, type Page } from "@playwright/test";
import { enterSignupCode, harnessEnv } from "./harness-env";

// Run against scripts/workspaces-preview.cjs in prepix-backend only. It uses a
// dedicated local DB and captures mail; no production email/payment is involved.
const api = harnessEnv("B2B_E2E_API_URL");
const password = "LocalPreview123";
/**
 * Seats are five separate figures now, never one sentence. `team.seatCount`
 * ("참여 1명 + 초대 2명 / 10석") still read as a single sum and omitted suspended
 * members entirely, which is the number the Dropbox admin watched refuse to
 * move while it quietly held the seats he thought he had released.
 */
async function expectSeats(
  page: Page,
  figures: { active: number; invited: number; remaining: number }
) {
  const panel = page.locator('[data-seats="split"]');
  for (const [name, value] of Object.entries(figures))
    await expect(panel.locator(`[data-seat="${name}"]`)).toHaveText(
      String(value)
    );
}

async function login(page: Page, email: string) {
  await expect(
    page.getByRole("heading", { name: "로그인", exact: true })
  ).toBeVisible();
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
}

/**
 * The point of this test is that it fails if provisioning regresses, and now
 * also if the personal/team distinction does (spec D13).
 *
 * A brand-new account must arrive in a space that is already its own, with no
 * create step in front of it — and that space must read as PERSONAL, not as a
 * team it happens to be alone in. Step 2 is no longer the old two-card fork
 * ("내 영상 편집하기 / 팀과 함께 시작하기"), which was a signup-time choice
 * between things that are now two persistent objects: the personal space is
 * simply there, and a team is a separate, explicit action taken later.
 */
// The personal and Business first-run paths live in onboarding-first-run.spec.ts.

/**
 * The join offer is the one conditional step, so both of its branches matter:
 * it must appear when `pendingInvitationCount` says there is something to
 * join, and skipping it must land on the workspace the account already has.
 */
test("first run offers a waiting invitation and skipping it goes on to the first question", async ({
  page,
  request,
}) => {
  const email = `invitee-${Date.now()}@example.test`;
  expect(
    (
      await request.post(`${api}/v2/auth/register`, {
        data: { email, password, username: email.split("@")[0] },
      })
    ).status()
  ).toBe(201);
  const owner = (
    await (
      await request.post(`${api}/v2/auth/email/login`, {
        data: { email: "owner@example.test", password },
      })
    ).json()
  ).data;
  const headers = { Authorization: `Bearer ${owner.accessToken}` };
  // A fixed name on purpose: same creator + same name resumes, so repeated
  // runs do not eat into this account's creation allowance.
  const workspace = (
    await (
      await request.post(`${api}/v2/workspaces`, {
        headers,
        data: { name: "Join offer team" },
      })
    ).json()
  ).data.workspace;
  expect(
    (
      await request.post(`${api}/v2/workspaces/${workspace.id}/invitations`, {
        headers,
        data: { emails: [email], role: "reviewer" },
      })
    ).status()
  ).toBe(201);

  // /start is public — a signed-out visitor gets the connect-your-account
  // panel, not a redirect, and signing in from it comes straight back.
  await page.goto("/start?locale=ko");
  await page
    .getByRole("link", { name: "이미 계정이 있어요", exact: true })
    .click();
  await login(page, email);
  // An email account that never entered its code is sent to the code page
  // first, and comes back to /start.
  await enterSignupCode(page, api, email);
  await expect(page).toHaveURL(/\/start\b/);
  await expect(
    page.getByRole("heading", { name: "초대가 도착했어요" })
  ).toBeVisible();
  // Skippable, visibly — never a silent completion.
  await page.getByRole("button", { name: "나중에 하기", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Prepix를 어떻게 쓰실 건가요?" })
  ).toBeVisible();
  // Landing on your OWN space, not on the team that invited you. (The personal
  // space has its own name now, drawn in the preview, so the account name may
  // appear there.)
  await expect(page.getByText("Join offer team")).toHaveCount(0);
});
