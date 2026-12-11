import { test, expect, type APIRequestContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { account, api, harnessEnv, json, login, team, buyer } from "./helpers";

// Renewal re-consent (SOT: backend/docs/b2b-legal-floor.md). Payments go to the
// harness's PG double; the period and the earlier product version are set in
// the disposable test database of the container B2B_E2E_PG_CONTAINER names.
const double = harnessEnv("B2B_E2E_PG_DOUBLE_URL");
const web = harnessEnv("B2B_E2E_WEB_URL");
function sql(query: string) {
  return execFileSync("docker", ["exec", harnessEnv("B2B_E2E_PG_CONTAINER"), "psql", "-q", "-U", "prepix_test", "-d", "prepix_onboarding", "-Atc", query], { encoding: "utf8" }).trim();
}
const won = (n: number) => `${new Intl.NumberFormat("ko-KR").format(n)}원`;

/** A team with business details and its first month bought by API and paid through the window double. */
async function paidByOrder(request: APIRequestContext, label: string) {
  const owner = await account(request, label);
  const h = owner.headers;
  const id = await team(request, owner);
  const base = `${api}/v2/workspaces/${id}/b2b`;
  const schemaVersion = (await json(request.get(`${base}/billing`, { headers: h }))).readiness.profileSchemaVersion as string;
  expect((await request.put(`${base}/billing/profile`, { headers: h, data: { requestKey: randomUUID(), revision: null, schemaVersion, ...buyer } })).status()).toBe(200);
  const product = (await json(request.get(`${base}/commerce`, { headers: h }))).product;
  const quote = (await json(request.post(`${base}/commerce/quotes`, { headers: h, data: { requestKey: randomUUID(), productVersion: product.version, target: "initial", renewal: "one_off", extraSeats: 0, aiPacks: 0, storagePacks: 0 } }))).quote;
  const order = await json(request.post(`${base}/commerce/orders`, { headers: h, data: { requestKey: randomUUID(), quoteId: quote.id, buyer: { schemaVersion, ...buyer } } }));
  const checkout = await json(request.get(`${base}/commerce/orders/${order.orderId}/checkout`, { headers: h }));
  const back = await request.get(`${double}/checkout/approve?${new URLSearchParams({ clientKey: checkout.client.clientKey, orderId: checkout.providerOrderId, amount: String(checkout.amount), orderName: checkout.orderName, successUrl: `${web}/r`, failUrl: `${web}/f` })}`, { maxRedirects: 0 });
  const paymentKey = new URL(back.headers().location).searchParams.get("paymentKey");
  await request.post(`${base}/commerce/orders/${order.orderId}/confirm`, { headers: h, data: { paymentKey } });
  await expect.poll(async () => (await json(request.get(`${base}/commerce/orders/${order.orderId}`, { headers: h }))).order.state, { timeout: 30_000 }).toBe("applied");
  return { owner, h, id, base, product, total: quote.amounts.totalKrw as number };
}

/** Automatic renewal consented under an older product version, then the
 * worker's re-consent requirement (it runs once a minute). */
async function consentRequired(request: APIRequestContext, t: Awaited<ReturnType<typeof paidByOrder>>, oldBaseSupply: number) {
  const billing = await json(request.get(`${t.base}/billing`, { headers: t.h }));
  const start = await json(request.post(`${t.base}/billing/methods/registrations`, { headers: t.h, data: { requestKey: randomUUID(), consentVersion: billing.readiness.autoPayConsentVersion } }));
  const auth = await request.get(`${double}/billing-auth/approve?${new URLSearchParams({ clientKey: start.checkout.clientKey, customerKey: start.customerKey, successUrl: `${web}/r`, failUrl: `${web}/f` })}`, { maxRedirects: 0 });
  const authKey = new URL(auth.headers().location).searchParams.get("authKey");
  await request.post(`${t.base}/billing/methods/registrations/${start.methodId}/complete`, { headers: t.h, data: { requestKey: randomUUID(), customerKey: start.customerKey, authKey } });
  await expect.poll(async () => (await json(request.get(`${t.base}/billing`, { headers: t.h }))).methods.some((m: { state: string }) => m.state === "active")).toBe(true);
  const renewal = await request.put(`${t.base}/billing/renewal`, {
    headers: t.h,
    data: { requestKey: randomUUID(), revision: billing.renewal.revision, mode: "automatic", methodId: start.methodId, extraSeats: 0, aiPacks: 0, storagePacks: 0, retainedUserIds: [], consentVersion: billing.readiness.autoPayConsentVersion, productVersion: t.product.version },
  });
  expect(renewal.status()).toBe(200);
  // Consent is answerable in the 30 days before the charge, and the charge is
  // at the period's end. A first period bought in a 31-day month opens its
  // window a day later, so the period is cut short: every run starts inside it.
  sql(`update b2b_entitlement_periods set ends_at = ends_at - interval '2 days' where workspace_id = '${t.id}' and state = 'active'`);
  sql(`update b2b_teams set period_ends_at = period_ends_at - interval '2 days' where workspace_id = '${t.id}'`);
  const old = `e2e-legal-old-${randomUUID()}`;
  sql(`insert into b2b_product_versions (version, conditions_hash, conditions, created_at)
       select '${old}', md5('${old}'), jsonb_set(jsonb_set(conditions, '{version}', '"${old}"'), '{base,supplyKrw}', '${oldBaseSupply}'), now()
         from b2b_product_versions where version = '${t.product.version}'`);
  expect(sql(`update b2b_renewal_plans set consented_product_version = '${old}' where workspace_id = '${t.id}' returning mode`)).toBe("automatic");
  let consent: { id: string; state: string } | undefined;
  await expect
    .poll(async () => {
      consent = (await json(request.get(`${t.base}/billing`, { headers: t.h }))).renewalConsent ?? undefined;
      return consent?.state;
    }, { timeout: 150_000, intervals: [5_000] })
    .toBe("required");
  return consent!;
}

test("owner consents to a price increase: a stale total is refused, the fresh one renews automatically", async ({ page, request }) => {
  test.setTimeout(300_000);
  const t = await paidByOrder(request, "legal-consent");
  const consent = await consentRequired(request, t, 80_000);
  // The first view is stale: it still shows an older total.
  let stale = true;
  await page.route(`${t.base}/billing`, async (route) => {
    if (route.request().method() !== "GET" || !stale) return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    if (body.data?.renewalConsent) body.data.renewalConsent.toTotalKrw = 99_000;
    return route.fulfill({ response, json: body });
  });
  const asked: number[] = [];
  await page.route(`${t.base}/billing/renewal/consents/${consent.id}/accept`, (route) => {
    asked.push(route.request().postDataJSON().expectedTotalKrw);
    stale = false;
    return route.continue();
  });
  await login(page, t.owner, `/dashboard/workspaces/${t.id}/plan`);
  const card = page.getByRole("region", { name: "갱신 금액 변경 · 동의가 필요합니다" });
  await expect(card).toContainText("다음 갱신 금액이 올라갑니다.");
  await expect(card.locator("[data-consent-total]")).toHaveText("88,000원 → 99,000원");
  await expect(card.locator("[data-short-notice]")).toBeVisible();
  const box = card.getByRole("checkbox", { name: /자동결제하는 데 동의합니다/ });
  await box.check();
  await card.getByRole("button", { name: "동의하고 갱신 · 99,000원", exact: true }).click();
  await expect(card).toContainText("갱신 금액이나 상품이 바뀌었습니다. 새 금액을 확인하고 다시 동의해 주세요.");
  await expect(card.locator("[data-consent-total]")).toHaveText(`88,000원 → ${won(t.total)}`);
  await expect(box).not.toBeChecked();
  const fresh = card.getByRole("button", { name: `동의하고 갱신 · ${won(t.total)}`, exact: true });
  await expect(fresh).toBeDisabled();
  await box.check();
  await fresh.click();
  await expect(page.locator('[data-consent-state="consented"]')).toContainText(`바뀐 갱신 금액 ${won(t.total)}에 동의했습니다`);
  // The stale total went out and was refused; the consent on record is the fresh one.
  expect(asked).toEqual([99_000, t.total]);
  expect((await json(request.get(`${t.base}/billing`, { headers: t.h }))).renewal).toMatchObject({ mode: "automatic", consentedProductVersion: t.product.version, pausedReason: null });
});

test("owner declines changed renewal terms; the plan says the team ends with the period", async ({ page, request }) => {
  test.setTimeout(300_000);
  const t = await paidByOrder(request, "legal-decline");
  // A 0-won earlier version can't be read back: the question goes out as
  // changed terms with an unknown earlier total.
  await consentRequired(request, t, 0);
  await login(page, t.owner, `/dashboard/workspaces/${t.id}/plan`);
  const card = page.getByRole("region", { name: "갱신 금액 변경 · 동의가 필요합니다" });
  await expect(card).toContainText("다음 갱신의 상품 조건이 바뀝니다.");
  await expect(card).toContainText("확인 불가");
  await card.getByRole("button", { name: "동의하지 않음 · 기간 끝에 종료", exact: true }).click();
  await expect(page.locator('[data-consent-state="declined"]')).toContainText("바뀐 갱신 금액에 동의하지 않았습니다");
  await page.goto(`/dashboard/workspaces/${t.id}/plan`);
  await expect(page.getByText("바뀐 갱신 금액에 동의하지 않아 이번 기간 끝에 종료돼요.")).toBeVisible();
});
