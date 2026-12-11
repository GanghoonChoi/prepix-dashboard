import { test, expect, type APIRequestContext } from "@playwright/test";
import { account, api, harnessEnv, json, login, team, type Account, section } from "./helpers";

// The first Business payment. Every charge goes to the harness's PG double.
const double = harnessEnv("B2B_E2E_PG_DOUBLE_URL");
/** An invitation made before paying: it waits for the payment. */
async function holdInvitation(request: APIRequestContext, owner: Account, id: string) {
  const email = `held-${crypto.randomUUID()}@example.test`;
  expect((await request.post(`${api}/v2/workspaces/${id}/b2b/invitations`, { headers: owner.headers, data: { requestKey: crypto.randomUUID(), email, kind: "internal", teamRole: "editor", assignSeat: true } })).status()).toBe(201);
  return email;
}

test("before paying, the owner cancels a held invitation in 멤버 and the checkout charges one seat", async ({ page, request }) => {
  const owner = await account(request, "billing-roster");
  const id = await team(request, owner);
  const held = await holdInvitation(request, owner, id);
  await login(page, owner, `/dashboard/workspaces/${id}?locale=ko`);
  await page.getByRole("link", { name: "멤버", exact: true }).click();
  const row = page.locator(`[data-invitation="${held}"]`);
  await expect(row).toContainText("결제 후 발송");
  await expect(page.getByRole("button", { name: "초대", exact: true })).toBeVisible();
  await row.getByRole("button", { name: `${held} 초대 작업` }).click();
  await page.getByRole("menuitem", { name: "초대 취소" }).click();
  await expect(row).toHaveCount(0);
  // The checkout charges for who is left: the owner.
  await page.goto(`/dashboard/workspaces/${id}/plan?locale=ko`);
  await expect(page.getByTestId("business-checkout")).toContainText("1석");
});

test("owner pays the first month once despite a lost charge reply, and the held invitation goes out", async ({ page, request }) => {
  const owner = await account(request, "billing-buy");
  const id = await team(request, owner);
  const base = `${api}/v2/workspaces/${id}/b2b`;
  const invited = await holdInvitation(request, owner, id);
  const back = `/start?locale=ko&step=app&workspace=${id}`;
  await login(page, owner, `/dashboard/workspaces/${id}/plan?${new URLSearchParams({ return: back })}`);
  const checkout = page.getByTestId("business-checkout");
  // Owner and one invited editor each use one paid seat.
  await expect(checkout).toContainText("2석");
  await expect(checkout).toContainText("멤버 1명 · 보낼 초대 1명");
  const pay = checkout.getByRole("button", { name: /카드 등록하고 .*원 결제/ });
  await expect(pay).toBeDisabled();
  await checkout.getByRole("checkbox", { name: /결제하는 데 동의합니다/ }).check();
  // The charge succeeds but its reply is lost: the retry asks for the same order.
  let charges = 0;
  await page.route(new RegExp(`/workspaces/${id}/b2b/billing/charge$`), async (route) => {
    charges++;
    if (charges === 1) {
      await route.fetch();
      return route.abort("failed");
    }
    return route.continue();
  });
  await pay.click();
  await page.waitForURL(`${double}/billing-auth?**`);
  await page.getByRole("link", { name: "카드 등록 완료" }).click();
  await page.waitForURL(`**/plan?registration=**`);
  // The card is completed by the server and the one-time key leaves the address.
  await expect.poll(() => page.url(), { timeout: 30_000 }).not.toContain("authKey");
  const retry = checkout.getByRole("button", { name: /^[\d,]+원 결제$/ });
  await expect(retry).toBeEnabled({ timeout: 30_000 });
  await retry.click();
  await page.waitForURL(`**${back}`, { timeout: 30_000 });
  expect(charges).toBe(2);
  const orders = await json(request.get(`${base}/commerce/orders`, { headers: owner.headers }));
  expect(orders.items).toHaveLength(1);
  expect(orders.items[0].state).toBe("applied");
  // The screen does not say when an invitation was mailed.
  const invitations = (await json(request.get(`${base}/invitations`, { headers: owner.headers }))).invitations;
  expect(invitations.find((i: { email: string }) => i.email === invited).deliveryState).not.toBe("held");
  // The team is active and the plan points at 멤버 instead of a second checkout.
  await page.goto(`/dashboard/workspaces/${id}/plan`);
  await expect(section(page, "Business")).toContainText("이용 중");
  await expect(page.getByRole("link", { name: "멤버 관리", exact: true })).toBeVisible();
  await expect(page.getByTestId("business-checkout")).toHaveCount(0);
});
