import { test, expect } from "@playwright/test";
import { account, invite, login, paidTeam } from "./helpers";

// 멤버 = 좌석: an editor holds a seat, a viewer needs none, and the seat follows the role.
test("seats follow roles: the fourth editor waits, a role change hands the seat on, and with no card the owner is sent to the plan", async ({ page, request }) => {
  test.setTimeout(120_000);
  const [owner, a, b, c, r] = await Promise.all(["seat-owner", "seat-a", "seat-b", "seat-c", "seat-reviewer"].map((l) => account(request, l)));
  const id = await paidTeam(request, owner);
  // Three seats: the owner took one with the purchase; a and b take the rest, c waits.
  for (const u of [a, b, c]) await invite(request, owner, id, null, u, "internal", "producer");
  await invite(request, owner, id, null, r, "internal", "reviewer");

  await login(page, owner, `/dashboard/workspaces/${id}/members`);
  const row = (email: string) => page.getByRole("row").filter({ hasText: email });
  const shortage = page.getByTestId("seat-shortage");
  await expect(shortage).toContainText("1명이 좌석을 기다리고");
  await expect(row(c.email).getByText("좌석 대기", { exact: true })).toBeVisible();
  await expect(row(a.email).getByText("좌석 대기", { exact: true })).toHaveCount(0);
  // Making a a viewer hands their seat to c, who was waiting.
  await row(a.email).getByLabel(/역할$/).selectOption("reviewer");
  await expect(row(c.email).getByText("좌석 대기", { exact: true })).toHaveCount(0);
  await expect(shortage).toHaveCount(0);
  // Back to editor with every seat taken: a waits, and the owner is offered
  // the seat at once. No card is on automatic renewal, so it points to the plan.
  await row(a.email).getByLabel(/역할$/).selectOption("editor");
  await expect(row(a.email).getByText("좌석 대기", { exact: true })).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "좌석 1개 추가" });
  await expect(dialog).toContainText("자동 결제에 등록된 카드가 없어");
  await expect(dialog.getByRole("link", { name: "플랜으로 이동" })).toBeVisible();
});
