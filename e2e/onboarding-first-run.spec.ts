import { test, expect, type Page } from "@playwright/test";
import { enterSignupCode, harnessEnv } from "./harness-env";

// Run against scripts/workspaces-preview.cjs in prepix-backend with new B2B
// teams on (B2B_TEST_ENABLED, B2B_TEST_NEW_TEAMS, B2B_TEST_LAUNCH_DEFAULTS)
// and the dashboard on NEXT_PUBLIC_START_ONBOARDING=1. Spec:
// docs/plans/onboarding-renewal-design-2026-10-08.md
const api = harnessEnv("B2B_E2E_API_URL");
const password = "LocalPreview123";

async function signup(page: Page, email: string, query = "") {
  await page.goto(`/signup?locale=ko${query}`);
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
  await page.getByLabel("사용자 이름", { exact: true }).fill(email.split("@")[0]);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.locator("#confirmPassword").fill(password);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "계정 만들기", exact: true }).click();
  await enterSignupCode(page, api, email);
}

async function get<T>(page: Page, path: string): Promise<T> {
  const token = await page.evaluate(() => localStorage.getItem("accessToken"));
  const response = await page.request.get(`${api}/v2${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).data as T;
}

test("personal: one answer, a name for your own workspace, then the app", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const email = `solo-${Date.now()}@example.test`;
  await signup(page, email);

  await expect(page).toHaveURL(/\/start\b/);
  await expect(page.getByRole("heading", { name: "Prepix를 어떻게 쓰실 건가요?" })).toBeVisible();
  await page.getByRole("button", { name: /혼자 쓸게요/ }).click();

  await expect(page.getByRole("heading", { name: "어떤 일을 하시나요?" })).toBeVisible();
  await page.getByRole("button", { name: "편집자", exact: true }).click();
  await page.getByRole("button", { name: "다음", exact: true }).click();

  await expect(page.getByRole("heading", { name: "워크스페이스 이름을 정해 주세요" })).toBeVisible();
  const name = page.getByLabel("워크스페이스 이름", { exact: true });
  await expect(name).toHaveValue(/의 워크스페이스$/);
  await name.fill("내 작업실");
  await page.getByRole("button", { name: "다음", exact: true }).click();

  await expect(page.getByRole("heading", { name: "데스크톱 앱을 설치해 주세요" })).toBeVisible();
  // No team steps on this path.
  await expect(page.getByText("결제")).toHaveCount(0);

  const profile = await get<{ useType: string; jobRole: string }>(page, "/users/profile");
  expect(profile.useType).toBe("personal");
  expect(profile.jobRole).toBe("editor");
  const list = await get<{ workspaces: { type: string; name: string }[] }>(page, "/workspaces");
  expect(list.workspaces.find((w) => w.type === "personal")?.name).toBe("내 작업실");

  // Changing your mind later: the plan page's Business card makes a team,
  // and from then on the team is where you start.
  await page.route(/\/v2\/subscriptions\/(current|plans)/, (route) =>
    route.fulfill({ json: { data: route.request().url().includes("/plans") ? [] : null } }),
  );
  await page.goto("/dashboard/plan?locale=ko");
  await page.getByRole("link", { name: "팀으로 시작하기", exact: true }).click();
  await page.getByLabel("회사 또는 팀 이름", { exact: true }).fill(`Later team ${Date.now()}`);
  await page.getByRole("button", { name: "팀 만들기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "팀원을 초대해 주세요" })).toBeVisible();
  expect((await get<{ useType: string }>(page, "/users/profile")).useType).toBe("team");
  expect(errors).toEqual([]);
});

test("business: team name, invitations held until payment, pay later lands on the team", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const suffix = Date.now();
  const email = `lead-${suffix}@example.test`;
  const hire = `hire-${suffix}@example.test`;
  const typo = `hrie-${suffix}@example.test`;
  await signup(page, email, `&returnTo=${encodeURIComponent("/start?intent=team")}`);

  await expect(page).toHaveURL(/\/start\?.*intent=team/);
  // The site already asked, so the first question is not asked again.
  await expect(page.getByRole("heading", { name: "Prepix를 어떻게 쓰실 건가요?" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "어떤 일을 하시나요?" })).toBeVisible();
  await page.getByRole("button", { name: "건너뛰기", exact: true }).click();

  await expect(page.getByRole("heading", { name: "팀 워크스페이스를 만들어요" })).toBeVisible();
  await page.getByLabel("회사 또는 팀 이름", { exact: true }).fill(`Studio ${suffix}`);
  await page.getByRole("button", { name: "6–20명", exact: true }).click();
  await page.getByRole("button", { name: "팀 만들기", exact: true }).click();

  await expect(page.getByRole("heading", { name: "팀원을 초대해 주세요" })).toBeVisible();
  // Your own address is dropped; every remaining paid role needs exactly one seat.
  await page.getByLabel("팀원 이메일", { exact: true }).fill(`${hire}, ${typo}, ${email}`);
  await expect(page.getByText(/나 포함 3명 → 3석/)).toBeVisible();
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await expect(page.getByText("결제가 끝나면 2명에게 초대 메일을 보내 드릴게요.")).toBeVisible();
  // A mistyped address is taken back before it costs a seat or gets mailed.
  await page.goBack();
  await page.getByRole("listitem").filter({ hasText: typo }).getByRole("button", { name: "취소" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: typo })).toHaveCount(0);
  await expect(page.getByText(/나 포함 2명 → 2석/)).toBeVisible();
  await page.getByRole("button", { name: "다음", exact: true }).click();

  await expect(page.getByRole("heading", { name: "결제 내용을 확인해 주세요" })).toBeVisible();
  await expect(page.getByText("2석", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "해외 결제: 좌석당 월 $129 + 세금" })).toHaveAttribute("href", /currency=USD&seats=2/);
  await expect(page.getByText("결제가 끝나면 1명에게 초대 메일을 보내 드릴게요.")).toBeVisible();
  await page.getByRole("button", { name: "나중에 결제할게요", exact: true }).click();

  await expect(page).toHaveURL(/\/dashboard\/workspaces\/[0-9a-f-]{36}/);
  await expect(page.getByText("결제하면 1명에게 초대가 발송됩니다.")).toBeVisible();
  const id = /workspaces\/([0-9a-f-]{36})/.exec(page.url())![1];
  const invitations = await get<{
    invitations: { email: string; deliveryState: string; revokedAt: string | null }[];
  }>(
    page,
    `/workspaces/${id}/b2b/invitations`,
  );
  expect(
    invitations.invitations.filter((i) => !i.revokedAt).map((i) => [i.email, i.deliveryState]),
  ).toEqual([[hire, "held"]]);
  const profile = await get<{ useType: string; teamSize: string }>(page, "/users/profile");
  expect(profile).toMatchObject({ useType: "team", teamSize: "6-20" });
  // The seat count /start showed is what the checkout charges: you and the
  // invited teammate, without an extra minimum-seat charge.
  await page.goto(`/dashboard/workspaces/${id}/plan?locale=ko`);
  await expect(page.getByTestId("business-checkout")).toContainText("2석");
  await expect(page.getByTestId("business-checkout")).toContainText("멤버 1명 · 보낼 초대 1명");
  // Coming back to "create your team" never offers a second team.
  await page.goto("/start?intent=team&step=workspace&locale=ko");
  await expect(page.locator("section").getByText(`Studio ${suffix}`)).toBeVisible();
  await expect(page.getByLabel("회사 또는 팀 이름", { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("an account that never answered is offered setup, and the plan page starts a team", async ({ page }) => {
  const email = `later-${Date.now()}@example.test`;
  await signup(page, email);
  await expect(page).toHaveURL(/\/start\b/);

  await page.goto("/dashboard?locale=ko");
  await expect(page.getByRole("link", { name: /시작 설정 마치기/ })).toBeVisible();
  await page.getByRole("link", { name: /시작 설정 마치기/ }).click();
  await expect(page.getByRole("heading", { name: "Prepix를 어떻게 쓰실 건가요?" })).toBeVisible();

  // The workspaces harness has no billing module; an empty personal catalogue
  // is enough — Business is a team plan and is always offered.
  await page.route(/\/v2\/subscriptions\/(current|plans)/, (route) =>
    route.fulfill({
      json: { data: route.request().url().includes("/plans") ? [] : null },
    }),
  );
  await page.goto("/dashboard/plan?locale=ko");
  await page.getByRole("link", { name: "팀으로 시작하기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "팀 워크스페이스를 만들어요" })).toBeVisible();
});

test("someone already in a team is not asked to set up", async ({ page }) => {
  const email = `member-${Date.now()}@example.test`;
  await signup(page, email);
  await expect(page).toHaveURL(/\/start\b/);
  const token = await page.evaluate(() => localStorage.getItem("accessToken"));
  const made = await page.request.post(`${api}/v2/workspaces`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { name: `Joined ${Date.now()}`, requestKey: crypto.randomUUID() },
  });
  expect(made.ok()).toBe(true);
  await page.goto("/dashboard?locale=ko");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /시작 설정 마치기/ })).toHaveCount(0);
});

test("the pay step always has a way out", async ({ page }) => {
  const suffix = Date.now();
  await signup(page, `stuck-${suffix}@example.test`, `&returnTo=${encodeURIComponent("/start?intent=team")}`);
  await page.getByRole("button", { name: "건너뛰기", exact: true }).click();
  await page.getByLabel("회사 또는 팀 이름", { exact: true }).fill(`Stuck ${suffix}`);
  await page.getByRole("button", { name: "팀 만들기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "팀원을 초대해 주세요" })).toBeVisible();
  // The team catalogue cannot be read (outage, product not on sale yet).
  await page.route(/\/b2b\/commerce$/, (route) => route.fulfill({ status: 503, json: {} }));
  await page.getByRole("button", { name: "나중에 할게요", exact: true }).click();
  await expect(page.getByRole("heading", { name: "결제 내용을 확인해 주세요" })).toBeVisible();
  await page.getByRole("button", { name: "나중에 결제할게요", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/workspaces\/[0-9a-f-]{36}/);
});

test("a returning user is never shown the first question again", async ({ page }) => {
  await signup(page, `back-${Date.now()}@example.test`);
  await page.getByRole("button", { name: /혼자 쓸게요/ }).click();
  await expect(page.getByRole("heading", { name: "어떤 일을 하시나요?" })).toBeVisible();
  // Record every heading the page ever shows, and make the profile slow.
  await page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    new MutationObserver(() => {
      for (const h of document.querySelectorAll("h1")) if (!seen.includes(h.textContent ?? "")) seen.push(h.textContent ?? "");
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.route(/\/v2\/users\/profile$/, async (route) => {
    if (route.request().method() === "GET") await new Promise((done) => setTimeout(done, 800));
    await route.continue();
  });
  await page.goto("/start?locale=ko");
  await expect(page.getByRole("heading", { name: "어떤 일을 하시나요?" })).toBeVisible();
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen).not.toContain("Prepix를 어떻게 쓰실 건가요?");
});

test("a team that has already paid skips past the pay step", async ({ page }) => {
  const suffix = Date.now();
  await signup(page, `paid-${suffix}@example.test`, `&returnTo=${encodeURIComponent("/start?intent=team")}`);
  await page.getByRole("button", { name: "건너뛰기", exact: true }).click();
  await page.getByLabel("회사 또는 팀 이름", { exact: true }).fill(`Paid ${suffix}`);
  await page.getByRole("button", { name: "팀 만들기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "팀원을 초대해 주세요" })).toBeVisible();
  // The catalogue reports a period already bought.
  await page.route(/\/b2b\/commerce$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.currentPeriod = {
      id: crypto.randomUUID(),
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      anchorDay: 8,
      extraSeats: 0,
      product: body.data.product,
    };
    await route.fulfill({ response, json: body });
  });
  await page.getByRole("button", { name: "나중에 할게요", exact: true }).click();
  await expect(page.getByText("이미 결제한 팀이에요.", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: /결제하기/ })).toHaveCount(0);
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await expect(page.getByRole("heading", { name: "데스크톱 앱을 설치해 주세요" })).toBeVisible();
});

test("right after making a team, signing in again lands on the team", async ({ page }) => {
  const suffix = Date.now();
  await signup(page, `again-${suffix}@example.test`, `&returnTo=${encodeURIComponent("/start?intent=team")}`);
  await page.getByRole("button", { name: "건너뛰기", exact: true }).click();
  await page.getByLabel("회사 또는 팀 이름", { exact: true }).fill(`Again ${suffix}`);
  await page.getByRole("button", { name: "팀 만들기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "팀원을 초대해 주세요" })).toBeVisible();
  // Straight from /start, without the dashboard refreshing the cached account.
  await page.goto("/login?locale=ko");
  await expect(page).toHaveURL(/\/dashboard\/workspaces\/[0-9a-f-]{36}/);
});
