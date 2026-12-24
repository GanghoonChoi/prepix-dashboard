import { test, expect } from "@playwright/test";
import { account, api, harnessEnv, json, login, team, buyer } from "./helpers";

// An order waiting for payment, paid from its own page through the window of
// the harness's PG double (the plan page lists every order with a link here).
const double = harnessEnv("B2B_E2E_PG_DOUBLE_URL");

test("owner pays an awaiting order from its page: a return under another account confirms nothing, the owner's return applies it once", async ({ page, request }) => {
  const owner = await account(request, "billing-scope");
  const id = await team(request, owner);
  const h = owner.headers,
    base = `${api}/v2/workspaces/${id}/b2b`;
  const product = (await json(request.get(`${base}/commerce`, { headers: h }))).product;
  const quote = (await json(request.post(`${base}/commerce/quotes`, { headers: h, data: { requestKey: crypto.randomUUID(), productVersion: product.version, target: "initial", renewal: "one_off", extraSeats: 0, aiPacks: 0, storagePacks: 0 } }))).quote;
  const order = await json(request.post(`${base}/commerce/orders`, { headers: h, data: { requestKey: crypto.randomUUID(), quoteId: quote.id, buyer: { schemaVersion: "local-v1", ...buyer } } }));
  const orderPage = `/dashboard/workspaces/${id}/plan/orders/${order.orderId}`;
  let confirms = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith(`/commerce/orders/${order.orderId}/confirm`)) confirms++;
  });
  await login(page, owner, orderPage);
  await page.getByRole("button", { name: /^결제하기/ }).click();
  await page.waitForURL(`${double}/checkout?**`);
  const approve = await page.getByRole("link", { name: "결제 인증 완료" }).getAttribute("href");

  // The return opens under another account: the start record this browser kept
  // names a different user than the one signed in.
  await page.goto(orderPage);
  await expect(page.getByRole("button", { name: /^결제하기/ })).toBeVisible();
  const startedBy = (userId: string) =>
    page.evaluate((u) => {
      for (const k of Object.keys(localStorage))
        if (k.startsWith("prepix-b2b-pg:")) {
          const v = JSON.parse(localStorage.getItem(k)!);
          v.scope.userId = u;
          localStorage.setItem(k, JSON.stringify(v));
        }
    }, userId);
  const own = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("prepix-b2b-pg:"))!)!).scope.userId as string);
  await startedBy("00000000-0000-4000-8000-000000000000");
  await page.goto(approve!.startsWith("http") ? approve! : `${double}${approve}`);
  await page.waitForURL(`**/plan/orders/**`);
  await expect(page.getByText(/결제를 확정하지 않았습니다/)).toBeVisible();
  expect((await json(request.get(`${base}/commerce/orders/${order.orderId}`, { headers: h }))).order.state).toBe("awaiting_payment");

  // Back in the account that started it, the same return confirms, once.
  await startedBy(own);
  await page.reload();
  await expect(page.getByText("반영 완료", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(confirms).toBe(1);
});
