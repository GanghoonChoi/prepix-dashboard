import { test, expect } from "@playwright/test";
import { account, paidTeam, password } from "./helpers";

test("a deep link opened signed out survives a reload and a wrong password, then lands on its page", async ({ page, request }) => {
  const owner = await account(request, "return");
  const destination = `/dashboard/workspaces/${await paidTeam(request, owner)}/members`;
  await page.goto(destination);
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("이메일", { exact: true }).fill(owner.email);
  await page.reload();
  await page.getByLabel("이메일", { exact: true }).fill(owner.email);
  await page.getByLabel("비밀번호", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.reload();
  await page.getByLabel("이메일", { exact: true }).fill(owner.email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(destination));
});
