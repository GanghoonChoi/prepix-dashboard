import { test, expect } from "@playwright/test";
import { account, api, harnessEnv, json, login, team, section, buyer } from "./helpers";

// Payments go to the harness's PG double; the operator's decision is the
// operations API, keyed by the harness's default key.
const double = harnessEnv("B2B_E2E_PG_DOUBLE_URL");
const web = harnessEnv("B2B_E2E_WEB_URL");
const opsKey = process.env.B2B_E2E_OPERATIONS_KEY ?? "local-preview-operations-key-0123456789";

test("owner asks a refund of one extra seat: reserved, then refunded once the operator approves; the next account in the browser sees none of it", async ({ page, request }) => {
  const owner = await account(request, "billing-card");
  const id = await team(request, owner);
  const h = owner.headers,
    base = `${api}/v2/workspaces/${id}/b2b`;
  // Business details, the first month and then two extra seats, by API, each paid through the window double.
  expect((await request.put(`${base}/billing/profile`, { headers: h, data: { requestKey: crypto.randomUUID(), revision: null, schemaVersion: "local-v1", ...buyer } })).status()).toBe(200);
  const product = (await json(request.get(`${base}/commerce`, { headers: h }))).product;
  const buy = async (target: string, extra: number, sourcePeriodId?: string) => {
    const quote = (await json(request.post(`${base}/commerce/quotes`, { headers: h, data: { requestKey: crypto.randomUUID(), productVersion: product.version, target, sourcePeriodId, renewal: "one_off", extraSeats: extra, aiPacks: 0, storagePacks: 0 } }))).quote;
    const order = await json(request.post(`${base}/commerce/orders`, { headers: h, data: { requestKey: crypto.randomUUID(), quoteId: quote.id, buyer: { schemaVersion: "local-v1", ...buyer } } }));
    const checkout = await json(request.get(`${base}/commerce/orders/${order.orderId}/checkout`, { headers: h }));
    const back = await request.get(`${double}/checkout/approve?${new URLSearchParams({ clientKey: checkout.client.clientKey, orderId: checkout.providerOrderId, amount: String(checkout.amount), orderName: checkout.orderName, successUrl: `${web}/r`, failUrl: `${web}/f` })}`, { maxRedirects: 0 });
    const paymentKey = new URL(back.headers().location).searchParams.get("paymentKey");
    await request.post(`${base}/commerce/orders/${order.orderId}/confirm`, { headers: h, data: { paymentKey } });
    await expect.poll(async () => (await json(request.get(`${base}/commerce/orders/${order.orderId}`, { headers: h }))).order.state, { timeout: 30_000 }).toBe("applied");
    return order.orderId as string;
  };
  await buy("initial", 0);
  const addition = await buy("current", 2, (await json(request.get(`${base}/commerce`, { headers: h }))).currentPeriod.id);

  await login(page, owner, `/dashboard/workspaces/${id}/plan/orders/${addition}`);
  await page.getByLabel("환불할 추가 이용권", { exact: true }).fill("1");
  await page.getByLabel("환불 사유", { exact: true }).fill("로컬 환불 확인");
  await page.getByRole("button", { name: "환불 금액 확인", exact: true }).click();
  await page.getByRole("button", { name: /^환불 요청/ }).click();
  await expect(page.locator('[data-refund-state="reserved"]')).toBeVisible();
  const refund = (await json(request.get(`${base}/commerce/refunds?orderId=${addition}`, { headers: h }))).items[0];
  const decided = await request.post(`${api}/v2/b2b/operations/refunds/${refund.id}/decision`, {
    headers: { "x-b2b-operations-key": opsKey },
    data: { decision: "approve", operator: "local operator", reason: "로컬 승인", expectedTotalKrw: refund.amounts.totalKrw },
  });
  expect((await decided.json()).data.refund.state).toBe("refunded");
  await page.reload();
  await expect(page.locator('[data-refund-state="refunded"]')).toBeVisible();

  // Another account in the same browser never sees this team's business details.
  await page.goto(`/dashboard/workspaces/${id}/plan`);
  await expect(section(page, "세금계산서 정보")).toContainText(buyer.businessName);
  const other = await account(request, "billing-other");
  const otherTeam = await team(request, other);
  await page.evaluate(() => localStorage.clear());
  await login(page, other, `/dashboard/workspaces/${otherTeam}/plan`);
  await expect(page.getByTestId("business-checkout")).toBeVisible();
  await expect(page.getByText(buyer.businessName)).toHaveCount(0);
  await page.goto(`/dashboard/workspaces/${id}/plan`);
  await expect(page.getByText(buyer.businessName)).toHaveCount(0);
});
