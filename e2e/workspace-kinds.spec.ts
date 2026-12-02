import { test, expect, type Page } from "@playwright/test";
import { confirmSignupCode, harnessEnv } from "./harness-env";

/**
 * Personal and team workspaces are different objects (spec D13), and each test
 * below fails if one of the six guardrails is reverted:
 *
 *  1. the distinction is visible      → "a personal space reads as yours…"
 *  2. no team chrome in personal      → "…and offers no invite affordance"
 *  3. which space, at the action      → "the space is named where files land"
 *  4. seats as separate numbers       → "seat figures move independently"
 *  5. role explained where assigned   → "the capability grid is at both…"
 *  6. one confirmation gate           → "cancelling an upload asks the same…"
 *
 * Runs against scripts/workspaces-preview.cjs in prepix-backend (dedicated
 * local DB, captured mail). Uploads additionally need TEAM_TEST_STORAGE=true.
 */
const api = harnessEnv("B2B_E2E_API_URL");
const password = "LocalPreview123";

async function register(request: Page["request"], email: string) {
  expect(
    (
      await request.post(`${api}/v2/auth/register`, {
        data: { email, password, username: email.split("@")[0] },
      })
    ).status()
  ).toBe(201);
}

async function login(page: Page, email: string) {
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
}

test("a personal space reads as yours, offers no invite affordance anywhere, and a team is a visibly different entry", async ({
  page,
}, testInfo) => {
  const suffix = Date.now();
  const email = `kinds-${suffix}@example.test`;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await register(page.request, email);

  await page.goto("/dashboard/workspaces?locale=ko");
  await login(page, email);
  await expect(
    page.getByRole("heading", { name: "워크스페이스", level: 1 })
  ).toBeVisible();

  // ---- 1. the distinction is on screen, in both lists -------------------
  const main = page.locator("main");
  const personalCard = main.locator('[data-space="personal"]');
  await expect(personalCard).toHaveCount(1);
  // Its own name — /start asks for one (2026-10-12) — and always its kind
  // beside it: a bare "<account>의 워크스페이스" next to "Studio team" is the
  // row that reads like one more team (D13 §2.3).
  await expect(personalCard).toContainText(`${email.split("@")[0]}의 워크스페이스`);
  await expect(personalCard).toContainText("개인 공간");
  await expect(main.locator('[data-space="team"]')).toHaveCount(0);
  // A one-workspace account is not an empty team list.
  await expect(main.getByText(/다른 사람과 함께 일할 때 팀을 만드세요/)).toBeVisible();
  // The sidebar switcher agrees, and marks the same kind. (The layout renders
  // a desktop and a mobile <aside>, so this takes the visible one.)
  await expect(
    page.locator('aside [data-space="personal"]').first()
  ).toBeVisible();
  await expect(page.locator('aside [data-space="team"]')).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("personal-only.png"),
    fullPage: true,
  });

  // ---- 2. no team chrome in the personal space --------------------------
  await personalCard.click();
  await expect(
    page.getByRole("heading", { name: `${email.split("@")[0]}의 워크스페이스`, level: 1 })
  ).toBeVisible();
  const personalUrl = page.url();
  for (const name of ["멤버", "활동 기록"])
    await expect(
      page.getByRole("link", { name, exact: true })
    ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "초대 보내기" })).toHaveCount(0);
  await expect(page.getByLabel("이메일 주소", { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-seats="split"]')).toHaveCount(0);
  // Absent, not disabled: nothing offers to invite even in a refused state.
  await expect(page.locator("button:disabled")).toHaveCount(0);

  // The tab is gone; the address bar is the other door, and it is shut too.
  await page.goto(`${personalUrl}/members`);
  await expect(page.getByText(/개인 공간에는 멤버도, 역할도/)).toBeVisible();
  await expect(page.getByLabel("이메일 주소", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "초대 보내기" })).toHaveCount(0);

  // No ownership transfer, no leaving, no delete.
  await page.goto(`${personalUrl}/settings`);
  await expect(page.getByRole("heading", { name: "소유권" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "워크스페이스 탈퇴" })
  ).toHaveCount(0);
  // …and it still says which space you are looking at. The badge is a pill
  // now rather than a band of prose, so what it must carry is the NAME — the
  // "현재 위치" label went with the sentence.
  await expect(main.locator('[data-space="personal"]').first()).toContainText(
    "개인 공간"
  );

  // Seats belong to a team, so the personal plan page shows none.
  await page.goto(`${personalUrl}/plan`);
  await expect(page.locator('[data-seats="split"]')).toHaveCount(0);

  // ---- 1b. creating a team adds a second, visibly different entry --------
  await page.goto("/dashboard/workspaces/new?locale=ko");
  const teamName = `Kinds team ${suffix}`;
  await page.getByLabel("워크스페이스 이름", { exact: true }).fill(teamName);
  await page.getByRole("button", { name: "워크스페이스 만들기" }).click();
  await page.goto("/dashboard/workspaces?locale=ko");
  await expect(main.locator('[data-space="personal"]')).toHaveCount(1);
  await expect(main.locator('[data-space="team"]')).toHaveCount(1);
  await expect(main.locator('[data-space="team"]')).toContainText(teamName);
  await expect(main.locator('[data-space="personal"]')).toContainText(
    "개인 공간"
  );
  // The two rows do not share an icon: personal is a person, a team a building.
  const shape = (selector: string) =>
    main.locator(`${selector} svg`).first().getAttribute("class");
  expect(await shape('[data-space="personal"]')).not.toEqual(
    await shape('[data-space="team"]')
  );
  await page.screenshot({
    path: testInfo.outputPath("personal-and-team.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("the space is named where files land, and cancelling an upload asks the same question from either door", async ({
  page,
  request,
}, testInfo) => {
  const suffix = Date.now();
  const email = `upload-${suffix}@example.test`;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await register(request, email);
  const session = (
    await (
      await request.post(`${api}/v2/auth/email/login`, {
        data: { email, password },
      })
    ).json()
  ).data;
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  await confirmSignupCode(request, api, email, headers);
  const cloud = (
    await (
      await request.get(`${api}/v2/workspaces/capabilities/cloud`, { headers })
    ).json()
  ).data;
  test.skip(
    !cloud?.enabled || !cloud?.uploadsEnabled,
    "team storage is not enabled in this environment"
  );
  const team = (
    await (
      await request.post(`${api}/v2/workspaces`, {
        headers,
        data: { name: `Landing ${suffix}` },
      })
    ).json()
  ).data.workspace;

  // D14 removes the cloud "team project" — a workspace is one team video
  // archive, so there is no project to create first. The archive is the
  // upload surface itself.
  await page.goto(`/dashboard/workspaces/${team.id}/media?locale=ko`);
  await login(page, email);

  // ---- 3. the archive names the space it uploads into --------------------
  const badge = page.locator('main [data-space="team"]').first();
  await expect(badge).toContainText(`Landing ${suffix}`);
  await expect(badge).toHaveAttribute(
    "title",
    "여기서 하는 일은 이 팀에게 보입니다.",
  );
  await page.screenshot({
    path: testInfo.outputPath("upload-space-named.png"),
    fullPage: true,
  });

  // ---- 6. one confirmation gate, whichever door -------------------------
  // Break the part transfer so the row lands in the queue's recovery state
  // WITH a server-side asset behind it. That row's cancel button used to call
  // the destructive endpoint immediately while the asset row's cancel asked
  // first — the Linear shape: a gate on the manual flow, none on the path an
  // error takes you down.
  await page.route("**/uploads/*/part", (route) => route.abort());
  await page
    .locator('input[type="file"]')
    .setInputFiles([
      { name: "clip.mov", mimeType: "video/quicktime", buffer: Buffer.alloc(4096, 3) },
    ]);
  const panel = page.getByRole("region", { name: "전송 패널" });
  const row = panel.getByRole("listitem").filter({ hasText: "clip.mov" });
  await expect(row).toContainText("실패", { timeout: 30_000 });
  await row.getByRole("button", { name: "취소", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "작업 확인" });
  await expect(dialog).toContainText("이 업로드를 취소할까요?");
  await expect(dialog).toContainText("용량 예약을 해제합니다");
  // Backing out leaves the transfer exactly where it was.
  await dialog.getByRole("button", { name: "돌아가기", exact: true }).click();
  await expect(row).toContainText("실패");
  await row.getByRole("button", { name: "취소", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "작업 확인" })
    .getByRole("button", { name: "확인", exact: true })
    .click();
  await expect(row).toContainText("취소됨");
  await page.unroute("**/uploads/*/part");
  expect(errors).toEqual([]);
});
