import { test, expect } from "@playwright/test";
import { account, api, enterSignupCode, fixture, login, password, team } from "./helpers";

// /start needs the dashboard on NEXT_PUBLIC_START_ONBOARDING=1. Spec:
// docs/plans/onboarding-renewal-design-2026-10-08.md

test("a new person signs up, works alone, names their workspace and reaches the app", async ({ page }) => {
  const email = `solo-${Date.now()}@example.test`;
  await page.goto("/signup?locale=ko");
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

  // Coming back later does not ask the answered question again.
  await page.goto("/start?locale=ko");
  await expect(page.getByRole("heading", { name: "어떤 일을 하시나요?" })).toBeVisible();
});

test("a team lead names the team, holds invitations until payment and pays later", async ({ page, request }) => {
  const lead = await account(request, "lead");
  const suffix = Date.now();
  const hire = `hire-${suffix}@example.test`;
  const typo = `hrie-${suffix}@example.test`;
  // The site's Business button sends people here with the first answer given,
  // so the next question is the first one asked.
  await login(page, lead, "/start?intent=team");
  await expect(page.getByRole("heading", { name: "어떤 일을 하시나요?" })).toBeVisible();
  await page.getByRole("button", { name: "건너뛰기", exact: true }).click();

  await expect(page.getByRole("heading", { name: "팀 워크스페이스를 만들어요" })).toBeVisible();
  await page.getByLabel("회사 또는 팀 이름", { exact: true }).fill(`Studio ${suffix}`);
  await page.getByRole("button", { name: "6–20명", exact: true }).click();
  await page.getByRole("button", { name: "팀 만들기", exact: true }).click();

  await expect(page.getByRole("heading", { name: "팀원을 초대해 주세요" })).toBeVisible();
  // Your own address is dropped; everyone else is one seat.
  await page.getByLabel("팀원 이메일", { exact: true }).fill(`${hire}, ${typo}, ${lead.email}`);
  await expect(page.getByText(/나 포함 3명 → 3석/)).toBeVisible();
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await expect(page.getByText("결제가 끝나면 2명에게 초대 메일을 보내 드릴게요.")).toBeVisible();
  // A mistyped address is taken back before it costs a seat or gets mailed.
  await page.goBack();
  await page.getByRole("listitem").filter({ hasText: typo }).getByRole("button", { name: "취소" }).click();
  await expect(page.getByText(/나 포함 2명 → 2석/)).toBeVisible();
  await page.getByRole("button", { name: "다음", exact: true }).click();

  await expect(page.getByRole("heading", { name: "결제 내용을 확인해 주세요" })).toBeVisible();
  await expect(page.getByText("2석", { exact: true })).toBeVisible();
  await expect(page.getByText("결제가 끝나면 1명에게 초대 메일을 보내 드릴게요.")).toBeVisible();
  await page.getByRole("button", { name: "나중에 결제할게요", exact: true }).click();

  await expect(page).toHaveURL(/\/dashboard\/workspaces\/[0-9a-f-]{36}/);
  await expect(page.getByText("결제하면 1명에게 초대가 발송됩니다.")).toBeVisible();
  const id = /workspaces\/([0-9a-f-]{36})/.exec(page.url())![1];
  // The checkout charges the seats /start showed: you and one invitation.
  await page.goto(`/dashboard/workspaces/${id}/plan?locale=ko`);
  await expect(page.getByTestId("business-checkout")).toContainText("2석");
  await expect(page.getByTestId("business-checkout")).toContainText("멤버 1명 · 보낼 초대 1명");

  // Coming back to "create your team" never offers a second team.
  await page.goto("/start?intent=team&step=workspace&locale=ko");
  await expect(page.locator("section").getByText(`Studio ${suffix}`)).toBeVisible();
  await expect(page.getByLabel("회사 또는 팀 이름", { exact: true })).toHaveCount(0);
});

test("an account that never answered is offered setup, and the plan page starts a team", async ({ page, request }) => {
  await login(page, await account(request, "later"), "/dashboard");
  await page.getByRole("link", { name: /시작 설정 마치기/ }).click();
  await expect(page.getByRole("heading", { name: "Prepix를 어떻게 쓰실 건가요?" })).toBeVisible();

  // The harness has no personal billing; an empty personal catalogue is
  // enough, Business is a team plan and is always offered.
  await page.route(/\/v2\/subscriptions\/(current|plans)/, (route) =>
    route.fulfill({ json: { data: route.request().url().includes("/plans") ? [] : null } }),
  );
  await page.goto("/dashboard/plan?locale=ko");
  await page.getByRole("link", { name: "팀으로 시작하기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "팀 워크스페이스를 만들어요" })).toBeVisible();
  await page.getByLabel("회사 또는 팀 이름", { exact: true }).fill(`Later team ${Date.now()}`);
  await page.getByRole("button", { name: "팀 만들기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "팀원을 초대해 주세요" })).toBeVisible();
});

test("someone already in a team is not asked to set up", async ({ page, request }) => {
  const member = await account(request, "member");
  await team(request, member);
  await login(page, member, "/dashboard");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /시작 설정 마치기/ })).toHaveCount(0);
});

test("a team that has already paid skips the pay step, and signing in again lands on the team", async ({ page, request }) => {
  await login(page, await account(request, "paid"), "/start?intent=team");
  await page.getByRole("button", { name: "건너뛰기", exact: true }).click();
  await page.getByLabel("회사 또는 팀 이름", { exact: true }).fill(`Paid ${Date.now()}`);
  await page.getByRole("button", { name: "팀 만들기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "팀원을 초대해 주세요" })).toBeVisible();
  const id = /workspace=([0-9a-f-]{36})/.exec(page.url())![1];
  fixture("b2b-paid-test-fixture.cjs", { workspaceId: id, action: "purchase", target: "initial" });

  await page.getByRole("button", { name: "나중에 할게요", exact: true }).click();
  await expect(page.getByText("이미 결제한 팀이에요.", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: /결제하기/ })).toHaveCount(0);
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await expect(page.getByRole("heading", { name: "데스크톱 앱을 설치해 주세요" })).toBeVisible();

  // Straight from /start, without the dashboard refreshing the cached account.
  await page.goto("/login?locale=ko");
  await expect(page).toHaveURL(/\/dashboard\/workspaces\/[0-9a-f-]{36}/);
});
