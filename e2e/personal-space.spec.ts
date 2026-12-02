import { test, expect } from "@playwright/test";
import { account, login } from "./helpers";

test("a personal space is one card with no members: no invite controls, and /members refuses", async ({ page, request }) => {
  const user = await account(request, "kinds");
  await login(page, user, "/dashboard/workspaces");
  const personalCard = page.locator("main").locator('[data-space="personal"]');
  await expect(personalCard).toHaveCount(1);
  await expect(personalCard).toContainText("개인 공간");

  await personalCard.click();
  // Provisioned with the account's name.
  await expect(page.getByRole("heading", { name: `${user.label}의 워크스페이스`, level: 1 })).toBeVisible();
  for (const name of ["멤버", "활동 기록"]) await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "초대 보내기" })).toHaveCount(0);
  await expect(page.getByLabel("이메일 주소", { exact: true })).toHaveCount(0);

  // The address bar is the other door, and it is shut too.
  await page.goto(`${page.url()}/members`);
  await expect(page.getByText(/개인 공간에는 멤버도, 역할도/)).toBeVisible();
});
