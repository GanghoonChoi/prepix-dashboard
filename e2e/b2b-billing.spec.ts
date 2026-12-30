import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { confirmSignupCode, harnessEnv } from "./harness-env";

// Real Chrome, real local Nest/JWT API and PostgreSQL; the payment provider is
// the local HTTP PG double (scripts/b2b-pg-double.cjs). Requires the preview
// harness with B2B_TEST_BILLING=true. Nothing here touches a real PG.
const api = harnessEnv("B2B_E2E_API_URL");
const double = process.env.B2B_E2E_PG_DOUBLE_URL ?? "http://127.0.0.1:3547";
const opsKey = process.env.B2B_E2E_OPERATIONS_KEY ?? "local-preview-operations-key-0123456789";
const password = "LocalPreview123";

async function account(request: APIRequestContext, prefix: string) {
  const email = `${prefix}-${crypto.randomUUID()}@example.test`;
  expect((await request.post(`${api}/v2/auth/register`, { data: { email, password, username: prefix } })).status()).toBe(201);
  const session = (await (await request.post(`${api}/v2/auth/email/login`, { data: { email, password } })).json()).data;
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  // These flows end on /start, which sends an account that owes its sign-up code away first.
  await confirmSignupCode(request, api, email, headers);
  return { email, headers };
}
async function team(request: APIRequestContext, headers: Record<string, string>) {
  const created = await request.post(`${api}/v2/workspaces`, { headers, data: { name: "로컬 결제 팀", requestKey: crypto.randomUUID() } });
  expect(created.status()).toBe(201);
  const id = (await created.json()).data.workspace.id as string;
  const billing = (await (await request.get(`${api}/v2/workspaces/${id}/b2b/billing`, { headers })).json()).data;
  test.skip(!billing?.readiness?.billing, "Requires the preview harness with B2B_TEST_BILLING=true");
  return id;
}
async function login(page: Page, email: string, path: string) {
  await page.goto(`/login?returnTo=${encodeURIComponent(path)}&locale=ko`);
  await page.getByLabel("이메일", { exact: true }).fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password);
  await page.getByRole("button", { name: "계속하기", exact: true }).click();
}
const buyer = {
  businessName: "로컬 결제 주식회사",
  businessRegistrationNumber: "1234567890",
  representative: "로컬 대표",
  address: "서울 로컬구 1",
  receiptEmail: "invoice@example.test",
  contactName: "로컬 담당",
  contactPhone: "010-1234-5678",
};

/** A one-off checkout order made through the API: the window path the order
 * page still serves (the plan page itself charges the registered card). */
async function checkoutOrder(request: APIRequestContext, id: string, h: Record<string, string>) {
  const base = `${api}/v2/workspaces/${id}/b2b`;
  const product = (await (await request.get(`${base}/commerce`, { headers: h })).json()).data.product;
  const quote = (await (await request.post(`${base}/commerce/quotes`, { headers: h, data: { requestKey: crypto.randomUUID(), productVersion: product.version, target: "initial", renewal: "one_off", extraSeats: 0, aiPacks: 0, storagePacks: 0 } })).json()).data.quote;
  const order = (await (await request.post(`${base}/commerce/orders`, { headers: h, data: { requestKey: crypto.randomUUID(), quoteId: quote.id, buyer: { schemaVersion: "local-v1", ...buyer } } })).json()).data;
  return order.orderId as string;
}

test("a late payment return cannot clear the query of the next client-side view", async ({ page, request }) => {
  const owner = await account(request, "billing-late-return");
  const id = await team(request, owner.headers);
  const orderId = await checkoutOrder(request, id, owner.headers);
  await login(page, owner.email, `/dashboard/workspaces/${id}/plan/orders/${orderId}`);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let received!: () => void;
  const completed = new Promise<void>((resolve) => { received = resolve; });
  let handled!: () => void;
  const handlerDone = new Promise<void>((resolve) => { handled = resolve; });
  let calls = 0;
  await page.route(`${api}/v2/workspaces/${id}/b2b/commerce/orders/*/confirm`, async (route) => {
    calls++;
    const response = await route.fetch();
    received();
    await gate;
    try { await route.fulfill({ response }); } finally { handled(); }
  });
  try {
    await page.getByRole("button", { name: /^결제하기/ }).click();
    await page.waitForURL(`${double}/checkout?**`);
    await page.getByRole("link", { name: "결제 인증 완료" }).click();
    await completed;
    // Next Link keeps the original JS promise alive while unmounting the order.
    await page.getByRole("link", { name: "플랜과 결제로 돌아가기", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/workspaces/${id}/plan$`));
    await page.evaluate(() => {
      window.history.replaceState(null, "", `${window.location.pathname}?return_probe=preserve`);
    });
    release();
    await handlerDone;
    await expect(page.getByRole("heading", { name: "플랜과 결제", exact: true })).toBeVisible();
    expect(new URL(page.url()).searchParams.get("return_probe")).toBe("preserve");
    expect(calls).toBe(1);
    const orders = (await (await request.get(`${api}/v2/workspaces/${id}/b2b/commerce/orders`, { headers: owner.headers })).json()).data;
    expect(orders.items).toHaveLength(1);
    await expect.poll(async () => {
      const current = (await (await request.get(`${api}/v2/workspaces/${id}/b2b/commerce/orders`, { headers: owner.headers })).json()).data;
      return current.items[0].state;
    }).toBe("applied");
  } finally { release(); }
});
/** A titled card on the plan page (플랜과 결제 is one page since 2026-10-12). */
const section = (page: Page, title: string) => page.locator("section", { has: page.getByRole("heading", { name: title, exact: true }) });

test("Before paying, 멤버 is in the sidebar: a held invitation is added and cancelled there", async ({ page, request }) => {
  const owner = await account(request, "billing-roster");
  const id = await team(request, owner.headers);
  const held = `held-${crypto.randomUUID()}@example.test`;
  expect((await request.post(`${api}/v2/workspaces/${id}/b2b/invitations`, { headers: owner.headers, data: { requestKey: crypto.randomUUID(), email: held, kind: "internal", teamRole: "editor", assignSeat: true } })).status()).toBe(201);
  await login(page, owner.email, `/dashboard/workspaces/${id}?locale=ko`);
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

test("Business checkout: details, one card window, the first month charged once despite a lost reply, then back to /start", async ({ page, request }) => {
  const owner = await account(request, "billing-buy");
  const id = await team(request, owner.headers);
  const h = owner.headers,
    base = `${api}/v2/workspaces/${id}/b2b`;
  // An invitation made before paying waits for the payment.
  const invited = `held-${crypto.randomUUID()}@example.test`;
  expect((await request.post(`${base}/invitations`, { headers: h, data: { requestKey: crypto.randomUUID(), email: invited, kind: "internal", teamRole: "editor", assignSeat: true } })).status()).toBe(201);
  const back = `/start?locale=ko&step=app&workspace=${id}`;
  await login(page, owner.email, `/dashboard/workspaces/${id}/plan?${new URLSearchParams({ return: back })}`);
  const checkout = page.getByTestId("business-checkout");
  // Owner and one invited editor each use one paid seat.
  await expect(checkout).toContainText("2석");
  await expect(checkout).toContainText("멤버 1명 · 보낼 초대 1명");
  // No business details to start (2026-10-20).
  await expect(checkout.getByLabel("상호", { exact: true })).toHaveCount(0);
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
  const orders = (await (await request.get(`${base}/commerce/orders`, { headers: h })).json()).data;
  expect(orders.items).toHaveLength(1);
  expect(orders.items[0].state).toBe("applied");
  const billing = (await (await request.get(`${base}/billing`, { headers: h })).json()).data;
  expect(billing.renewal.mode).toBe("automatic");
  expect(billing.profile).toBeNull();
  const status = (await (await request.get(`${base}/status`, { headers: h })).json()).data;
  expect(status.team.currentState).toBe("active");
  const invitations = (await (await request.get(`${base}/invitations`, { headers: h })).json()).data.invitations;
  expect(invitations.find((i: { email: string }) => i.email === invited).deliveryState).not.toBe("held");
  // The plan page now points at People instead of a second checkout.
  await page.goto(`/dashboard/workspaces/${id}/plan`);
  await expect(page.getByRole("link", { name: "멤버 관리", exact: true })).toBeVisible();
  await expect(page.getByTestId("business-checkout")).toHaveCount(0);
});

test("card, invoice details, resume, refund reservation and account switch keep teams and accounts apart", async ({ page, request }) => {
  const owner = await account(request, "billing-card");
  const id = await team(request, owner.headers);
  const h = owner.headers,
    base = `${api}/v2/workspaces/${id}/b2b`;
  // Buy the first month through the window double, then add a seat for the refund.
  const product = (await (await request.get(`${base}/commerce`, { headers: h })).json()).data.product;
  const buy = async (target: string, extra: number, sourcePeriodId?: string) => {
    const quote = (await (await request.post(`${base}/commerce/quotes`, { headers: h, data: { requestKey: crypto.randomUUID(), productVersion: product.version, target, sourcePeriodId, renewal: "one_off", extraSeats: extra, aiPacks: 0, storagePacks: 0 } })).json()).data.quote;
    const order = (await (await request.post(`${base}/commerce/orders`, { headers: h, data: { requestKey: crypto.randomUUID(), quoteId: quote.id, buyer: { schemaVersion: "local-v1", ...buyer } } })).json()).data;
    const checkout = (await (await request.get(`${base}/commerce/orders/${order.orderId}/checkout`, { headers: h })).json()).data;
    const back = await request.get(`${double}/checkout/approve?${new URLSearchParams({ clientKey: checkout.client.clientKey, orderId: checkout.providerOrderId, amount: String(checkout.amount), orderName: checkout.orderName, successUrl: "http://localhost:3541/r", failUrl: "http://localhost:3541/f" })}`, { maxRedirects: 0 });
    const paymentKey = new URL(back.headers().location).searchParams.get("paymentKey");
    await request.post(`${base}/commerce/orders/${order.orderId}/confirm`, { headers: h, data: { paymentKey } });
    for (let i = 0; i < 30; i++) {
      const state = (await (await request.get(`${base}/commerce/orders/${order.orderId}`, { headers: h })).json()).data.order.state;
      if (state === "applied") break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return order.orderId as string;
  };
  await buy("initial", 0);
  const period = (await (await request.get(`${base}/commerce`, { headers: h })).json()).data.currentPeriod;
  const addition = await buy("current", 2, period.id);
  await login(page, owner.email, `/dashboard/workspaces/${id}/plan`);
  const plan = section(page, "Business");
  await expect(plan).toContainText("자동결제가 꺼져 있어요");
  // Invoice details from their own line.
  await section(page, "세금계산서 정보").getByRole("button", { name: "입력", exact: true }).click();
  const details = page.getByRole("dialog", { name: "세금계산서 정보" });
  await details.getByLabel("상호", { exact: true }).fill(buyer.businessName);
  await details.getByLabel("사업자등록번호", { exact: true }).fill(buyer.businessRegistrationNumber);
  await details.getByLabel("대표자", { exact: true }).fill(buyer.representative);
  await details.getByLabel("사업장 주소", { exact: true }).fill(buyer.address);
  await details.getByLabel("세금계산서 이메일", { exact: true }).fill(buyer.receiptEmail);
  await details.getByLabel("담당자 이름", { exact: true }).fill(buyer.contactName);
  await details.getByLabel("담당자 연락처", { exact: true }).fill(buyer.contactPhone);
  await details.getByRole("button", { name: "저장", exact: true }).click();
  await expect(section(page, "세금계산서 정보")).toContainText(buyer.businessName);
  // The card: consent, one window, back here; the one-time key leaves the address.
  await section(page, "결제 수단").getByRole("button", { name: "등록", exact: true }).click();
  const add = page.getByRole("dialog", { name: "카드 등록" });
  await add.getByRole("checkbox", { name: /월 자동결제에 이 카드를 사용하는 데 동의합니다/ }).check();
  await add.getByRole("button", { name: "카드 입력", exact: true }).click();
  await page.waitForURL(`${double}/billing-auth?**`);
  await page.getByRole("link", { name: "카드 등록 완료" }).click();
  await page.waitForURL(`**/plan?registration=**`);
  await expect(page.getByText("카드를 등록했어요.")).toBeVisible();
  await expect(page.getByText("43301234****123*")).toBeVisible();
  await expect.poll(() => page.url()).not.toContain("authKey");
  // Resuming takes explicit consent and charges nothing by itself.
  await plan.getByRole("button", { name: "구독 다시 시작", exact: true }).click();
  const resume = page.getByRole("dialog", { name: "구독 다시 시작" });
  await resume.getByRole("checkbox").check();
  await resume.getByRole("button", { name: "다시 시작", exact: true }).click();
  await expect(plan).toContainText("이용 중");
  await expect(plan).not.toContainText("자동결제가 꺼져 있어요");
  const orders = (await (await request.get(`${base}/commerce/orders`, { headers: h })).json()).data;
  expect(orders.items).toHaveLength(2);
  // Refund one seat of the addition: reserved first, refunded after the operator.
  await page.goto(`/dashboard/workspaces/${id}/plan/orders/${addition}`);
  await page.getByLabel("환불할 추가 이용권", { exact: true }).fill("1");
  await page.getByLabel("환불 사유", { exact: true }).fill("로컬 환불 확인");
  await page.getByRole("button", { name: "환불 금액 확인", exact: true }).click();
  await page.getByRole("button", { name: /^환불 요청/ }).click();
  await expect(page.locator('[data-refund-state="reserved"]')).toBeVisible();
  const refund = (await (await request.get(`${base}/commerce/refunds?orderId=${addition}`, { headers: h })).json()).data.items[0];
  const decided = await request.post(`${api}/v2/b2b/operations/refunds/${refund.id}/decision`, {
    headers: { "x-b2b-operations-key": opsKey },
    data: { decision: "approve", operator: "local operator", reason: "로컬 승인", expectedTotalKrw: refund.amounts.totalKrw },
  });
  expect((await decided.json()).data.refund.state).toBe("refunded");
  await page.reload();
  await expect(page.locator('[data-refund-state="refunded"]')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/dashboard/workspaces/${id}/plan`);
  await expect(section(page, "세금계산서 정보")).toContainText(buyer.businessName);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/billing-plan-390.png", fullPage: true });
  // Another account in the same browser never sees this team's business data.
  const other = await account(request, "billing-other");
  const otherTeam = await team(request, other.headers);
  await page.evaluate(() => localStorage.clear());
  await login(page, other.email, `/dashboard/workspaces/${otherTeam}/plan`);
  await expect(page.getByTestId("business-checkout")).toBeVisible();
  await expect(page.getByText(buyer.businessName)).toHaveCount(0);
  await expect(page.getByText("43301234****123*")).toHaveCount(0);
  await page.goto(`/dashboard/workspaces/${id}/plan`);
  await expect(page.getByText(buyer.businessName)).toHaveCount(0);
});

test("a payment-window return confirms only in the scope that started it", async ({ page, request }) => {
  const owner = await account(request, "billing-scope");
  const id = await team(request, owner.headers);
  const h = owner.headers,
    base = `${api}/v2/workspaces/${id}/b2b`;
  const product = (await (await request.get(`${base}/commerce`, { headers: h })).json()).data.product;
  const quote = (await (await request.post(`${base}/commerce/quotes`, { headers: h, data: { requestKey: crypto.randomUUID(), productVersion: product.version, target: "initial", renewal: "one_off", extraSeats: 0, aiPacks: 0, storagePacks: 0 } })).json()).data.quote;
  const order = (await (await request.post(`${base}/commerce/orders`, { headers: h, data: { requestKey: crypto.randomUUID(), quoteId: quote.id, buyer: { schemaVersion: "local-v1", ...buyer } } })).json()).data;
  const orderPage = `/dashboard/workspaces/${id}/plan/orders/${order.orderId}`;
  await login(page, owner.email, orderPage);
  await page.getByRole("button", { name: /^결제하기/ }).click();
  await page.waitForURL(`${double}/checkout?**`);
  const approve = await page.getByRole("link", { name: "결제 인증 완료" }).getAttribute("href");
  // The return opens under another account: the start record names the first one.
  await page.goto(orderPage);
  await expect(page.getByRole("button", { name: /^결제하기/ })).toBeVisible();
  const tamper = (userId: string) =>
    page.evaluate((u) => {
      for (const k of Object.keys(localStorage))
        if (k.startsWith("prepix-b2b-pg:")) {
          const v = JSON.parse(localStorage.getItem(k)!);
          v.scope.userId = u;
          localStorage.setItem(k, JSON.stringify(v));
        }
      return Object.keys(localStorage).filter((k) => k.startsWith("prepix-b2b-pg:")).length;
    }, userId);
  const own = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("prepix-b2b-pg:"))!)!).scope.userId as string);
  expect(await tamper("00000000-0000-4000-8000-000000000000")).toBe(1);
  await page.goto(approve!.startsWith("http") ? approve! : `${double}${approve}`);
  await page.waitForURL(`**/plan/orders/**`);
  await expect(page.getByText(/결제를 확정하지 않았습니다/)).toBeVisible();
  const held = (await (await request.get(`${base}/commerce/orders/${order.orderId}`, { headers: h })).json()).data.order;
  expect(held.state).toBe("awaiting_payment");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Back in the scope that started it, the same return confirms.
  await tamper(own);
  await page.reload();
  await expect(page.getByText("반영 완료", { exact: true })).toBeVisible({ timeout: 30_000 });
});

test("USD Business on the terms before 2026-12-23 keeps $129 seats and $5 storage, keeps tax separate, and pins every payment to the signed-in account", async ({ page, request }) => {
  const owner = await account(request, "usd-billing-ui");
  const id = await team(request, owner.headers);
  type View = import("../lib/api/generated/b2b").InternationalBilling;
  let view: View = { available: true, currency: "USD", seatCents: 12900, storagePackCents: 500, account: null, pending: null, payments: [] };
  const inputs: { action: string; quantity: number; renewal: string; account: string | undefined }[] = [];
  let complete = false;
  await page.route(`${api}/v2/workspaces/${id}/b2b/international**`, async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (path.endsWith("/checkout")) {
      const input = req.postDataJSON();
      inputs.push({ ...input, account: req.headers()["x-prepix-account-id"] });
      const cents = input.quantity * (input.action === "storage" ? 500 : 12900);
      view = { ...view, pending: { id: crypto.randomUUID(), state: "open", checkoutUrl: "https://www.creem.io/test/b2b-ui", supplyCents: cents, expiresAt: new Date(Date.now() + 1800000).toISOString() } };
    } else if (path.endsWith("/refresh") && complete && view.pending) {
      const input = inputs.at(-1)!;
      const cents = view.pending.supplyCents;
      view = { ...view, pending: null, account: { seats: 1, storagePacks: (view.account?.storagePacks ?? 0) + (input.action === "storage" && input.renewal === "automatic" ? input.quantity : 0), cancelAtEnd: false, accessActive: true, revision: (view.account?.revision ?? -1) + 1, syncPending: false, status: "active", renewsAt: new Date(Date.now() + 30 * 86400000).toISOString() },
        payments: [{ id: crypto.randomUUID(), orderId: crypto.randomUUID(), paidAt: new Date().toISOString(), supplyCents: cents, taxCents: cents / 10, totalCents: cents * 1.1, refunded: false, refundPending: false, refundRequested: false, refundDenied: false }, ...view.payments] };
      complete = false;
    }
    await route.fulfill({ json: { data: view } });
  });
  const returnTo = `/start?intent=team&workspace=${id}&step=pay`;
  await login(page, owner.email, `/dashboard/workspaces/${id}/plan?${new URLSearchParams({ currency: "USD", return: returnTo })}`);
  await expect(page.getByRole("heading", { name: "Business · USD", exact: true })).toBeVisible();
  await expect(page.getByText("좌석당 월 $129 · 최소 1석 · 세금 별도", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "$129.00/월 결제 내용 확인" }).click();
  await expect(page.getByRole("link", { name: "결제창 열기" })).toHaveAttribute("href", "https://www.creem.io/test/b2b-ui");
  complete = true;
  // A provider payment can settle through polling before a manual click reaches the page.
  await expect(section(page, "결제 확인")).toHaveCount(0, { timeout: 15000 });
  // The provider returns to a clean plan URL; the scoped onboarding destination survives it.
  await page.goto(`/dashboard/workspaces/${id}/plan`);
  await expect(page.getByRole("link", { name: "팀 설정 계속하기" })).toHaveAttribute("href", returnTo);
  const storage = section(page, "저장공간 추가");
  await expect(storage).toContainText("100GB당 $5 + 세금");
  for (const mode of ["one_off", "automatic"]) {
    await storage.getByLabel("갱신 방식", { exact: true }).selectOption(mode);
    await storage.getByRole("button", { name: "구매 내용 확인" }).click();
    await expect(section(page, "결제 확인")).toContainText("공급가 $5.00");
    complete = true;
    await expect(section(page, "결제 확인")).toHaveCount(0, { timeout: 15000 });
  }
  await expect(page.getByText("다음 월 결제 $134.00 + 세금", { exact: true })).toBeVisible();
  await expect(page.getByText("(세금 $0.50 포함)", { exact: true })).toHaveCount(2);
  expect(inputs.map(i => [i.action, i.quantity, i.renewal])).toEqual([["start", 1, "automatic"], ["storage", 1, "one_off"], ["storage", 1, "automatic"]]);
  expect(inputs.every(i => !!i.account)).toBe(true);
  await page.screenshot({ path: "/tmp/prepix-b2b-usd-plan.png", fullPage: true });
});

test("USD Business today: $115 a seat, and no storage to buy on its own", async ({ page, request }) => {
  const owner = await account(request, "usd-billing-now");
  const id = await team(request, owner.headers);
  const view: import("../lib/api/generated/b2b").InternationalBilling = { available: true, currency: "USD", seatCents: 11500, storagePackCents: null, pending: null, payments: [],
    account: { seats: 2, storagePacks: 0, cancelAtEnd: false, accessActive: true, revision: 0, syncPending: false, status: "active", renewsAt: new Date(Date.now() + 30 * 86400000).toISOString() } };
  await page.route(`${api}/v2/workspaces/${id}/b2b/international**`, (route) => route.fulfill({ json: { data: view } }));
  await login(page, owner.email, `/dashboard/workspaces/${id}/plan?currency=USD`);
  await expect(page.getByText("좌석당 월 $115 · 최소 1석 · 세금 별도", { exact: true })).toBeVisible();
  await expect(page.getByText("다음 월 결제 $230.00 + 세금", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "저장공간 추가" })).toHaveCount(0);
  await expect(page.getByText("유지할 100GB 추가분")).toHaveCount(0);
});
