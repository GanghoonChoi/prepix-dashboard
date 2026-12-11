import { test, expect } from "@playwright/test";
import { account, fixture, invite, login, open, password, enrolledTeam } from "./helpers";

test("the owner hands the team to a member who accepts with their password; the former owner leaves", async ({ page, request, browser }) => {
  const owner = await account(request, "b2b-transfer-owner");
  const successor = await account(request, "b2b-transfer-successor");
  const teamId = await enrolledTeam(request, owner);
  fixture("b2b-test-fixture.cjs", { workspaceId: teamId, action: "activate" });
  await invite(request, owner, teamId, null, successor, "internal", "reviewer");
  const base = `/dashboard/workspaces/${teamId}`;

  await login(page, owner, `${base}/settings`);
  await page.getByLabel("새 소유자", { exact: true }).selectOption(successor.id);
  await page.getByRole("button", { name: "소유권 이전하기", exact: true }).click();
  await page.getByLabel("현재 비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "본인 확인하고 이전하기", exact: true }).click();
  await expect(page.getByText("소유권 이전 요청의 수락을 기다리고 있습니다.", { exact: true })).toBeVisible();

  // A reviewer has no settings page; the offer waits on the team home.
  const S = await open(browser, successor, base);
  await S.page.getByRole("button", { name: "소유자 수락하기", exact: true }).click();
  await S.page.getByLabel("현재 비밀번호", { exact: true }).fill(password);
  await S.page.getByRole("button", { name: "본인 확인하고 수락", exact: true }).click();
  await expect(S.page.getByRole("status").filter({ hasText: "소유권 이전 상태를 업데이트했습니다" })).toBeVisible();
  // Now the owner, the successor gets the transfer control in turn.
  await expect(S.page.getByLabel("새 소유자", { exact: true })).toBeVisible();

  // No longer the owner, the former owner may leave.
  await page.goto(`${base}/settings`);
  await page.getByRole("button", { name: "팀 나가기", exact: true }).click();
  await page.getByRole("button", { name: "팀 탈퇴 확인", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/workspaces(?:$|\?)/);
  await S.close();
});
