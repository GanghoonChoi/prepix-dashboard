import { test, expect, type Page } from "@playwright/test";
import { account, login } from "./helpers";

// A personal plan we bill. The harness has no billing module, so the
// subscription endpoints are answered here with the shapes the backend serves;
// sign-in and the dashboard are real.
const kakao = {
  id: "11111111-1111-4111-8111-111111111111",
  receiptNo: "PX261012-W5LBRB",
  provider: "portone",
  plan: "creator",
  interval: "month",
  amount: 39920,
  supplyAmount: 36291,
  vatAmount: 3629,
  currency: "KRW",
  status: "cancelled",
  cancelledAmount: 39920,
  method: "kakaopay",
  cardCompany: "농협카드",
  cardNumber: "543017******",
  approvalNo: "30012345",
  periodStart: "2026-10-12T09:43:46Z",
  periodEnd: "2026-11-12T09:43:46Z",
  paidAt: "2026-10-12T09:43:46Z",
  cancelledAt: "2026-10-12T10:03:59Z",
  hasPgReceipt: true,
};
const card = {
  ...kakao,
  id: "22222222-2222-4222-8222-222222222222",
  receiptNo: "PX261001-K7Q2MZ",
  provider: "tosspayments",
  amount: 49900,
  supplyAmount: 45364,
  vatAmount: 4536,
  status: "paid",
  cancelledAmount: 0,
  method: "card",
  cardCompany: "농협",
  cardNumber: "54301712****123*",
  approvalNo: "00941877",
  paidAt: "2026-10-01T05:49:11Z",
  cancelledAt: null,
};

test("payment history: the card slip opens in a new tab, the Prepix receipt shows supply, VAT and issuer, a cancelled payment's receipt states the refund", async ({ page, request }) => {
  const user = await account(request, "receipts", { verified: false });
  await page.route(/\/v2\/subscriptions\/(current|plans)$/, (route) =>
    route.fulfill({ json: { data: route.request().url().endsWith("/plans") ? [] : null } }),
  );
  await page.route(/\/v2\/subscriptions\/payments$/, (route) => route.fulfill({ json: { data: { payments: [kakao, card] } } }));
  await page.route(/\/v2\/subscriptions\/payments\/[^/]+\/pg-receipt$/, (route) =>
    route.fulfill({ json: { data: { url: "https://slip.example.test/kakao", verification: false } } }),
  );
  await page.route(/\/v2\/subscriptions\/payments\/[^/]+$/, (route) =>
    route.fulfill({
      json: {
        data: {
          ...(route.request().url().endsWith(card.id) ? card : kakao),
          buyer: { email: user.email },
          merchant: {
            name: "주식회사 라스커",
            representative: "유수진",
            businessNo: "407-81-33448",
            address: "대전광역시 유성구 문지로 193 (문지동), KAIST 문지캠퍼스 진리관 236호",
            phone: "050-6545-1805",
            email: "support@prepix.ai",
          },
        },
      },
    }),
  );
  await page.context().route("https://slip.example.test/**", (route) => route.fulfill({ body: "<title>slip</title>card slip", contentType: "text/html" }));

  await login(page, user, "/dashboard/plan?locale=ko");
  // 결제내역 is the second tab of 플랜과 결제.
  await page.getByRole("link", { name: "결제내역", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/plan\/payments$/);
  const history = page.getByRole("region", { name: "결제내역" });
  await expect(history.locator(`[data-payment="${kakao.receiptNo}"]`)).toContainText("취소완료");
  await expect(history.locator(`[data-payment="${kakao.receiptNo}"]`)).toContainText("카카오페이 · 승인번호 30012345");
  await expect(history.locator(`[data-payment="${card.receiptNo}"]`)).toContainText("결제완료");
  // A Toss slip asks the buyer to confirm; the page says so before they click.
  await expect(history).toContainText("본인 확인이 필요할 수 있어요");

  // The card company's slip opens in a new tab.
  const [tab] = await Promise.all([
    page.context().waitForEvent("page"),
    history.locator(`[data-payment="${kakao.receiptNo}"]`).getByRole("button", { name: /카드 매출전표/ }).click(),
  ]);
  await tab.waitForURL("https://slip.example.test/kakao");
  await tab.close();

  // Prepix's own receipt: issuer printed, refund stated.
  await history.locator(`[data-payment="${card.receiptNo}"]`).getByRole("link", { name: "영수증" }).click();
  const receipt = page.getByRole("article", { name: "영수증" });
  await expect(receipt).toContainText(card.receiptNo);
  await expect(receipt).toContainText("Prepix Creator 월간 구독");
  await expect(receipt).toContainText("45,364원");
  await expect(receipt).toContainText("4,536원");
  await expect(receipt).toContainText("승인번호");
  await expect(receipt).toContainText("407-81-33448");
  await expect(receipt).toContainText(user.email);
  await page.goto(`/dashboard/plan/receipts/${kakao.id}`);
  await expect(page.getByRole("article", { name: "영수증" })).toContainText("39,920원 환불되었습니다");
});

const month = (amount: number) => [{ interval: "month", currency: "KRW", unitAmount: amount, launchDiscountPercent: 0 }];
const plans = [
  { id: "free", displayName: "Free", status: "active", displayOrder: 0, inferenceSecondsPerMonth: 3600, videosPerMonth: -1, storageLimitBytes: -1, prices: [] },
  { id: "light", displayName: "Light", status: "active", displayOrder: 1, inferenceSecondsPerMonth: 10800, videosPerMonth: -1, storageLimitBytes: -1, prices: month(29900) },
  { id: "creator", displayName: "Creator", status: "active", displayOrder: 2, inferenceSecondsPerMonth: 18000, videosPerMonth: -1, storageLimitBytes: -1, prices: month(49900) },
];
const subscribed = (plan: string, scheduledPlan: string | null = null) => ({
  plan,
  status: "active",
  provider: "tosspayments",
  renews: true,
  manageable: true,
  scheduledPlan,
  currentPeriodStart: "2026-10-01T00:00:00+09:00",
  currentPeriodEnd: "2026-11-01T00:00:00+09:00",
  refundEligible: false,
  refund: { action: "none", rate: "none", daysElapsed: 9, pendingThreadId: null },
});
/** Answers the plan page; `onChange` sees exactly what the page asks the server to do. */
async function serve(page: Page, current: () => unknown, onChange: (body: Record<string, unknown>) => unknown) {
  await page.route(/\/v2\/subscriptions\/current$/, (route) => route.fulfill({ json: { data: current() } }));
  await page.route(/\/v2\/subscriptions\/plans(\?.*)?$/, (route) => route.fulfill({ json: { data: plans } }));
  await page.route(/\/v2\/subscriptions\/change-plan$/, (route) =>
    route.fulfill({ json: { data: onChange(route.request().postDataJSON() as Record<string, unknown>) } }),
  );
}

test("Light to Creator: the dialog says the amount, minutes, dates and refund terms, and charges exactly that amount", async ({ page, request }) => {
  const user = await account(request, "switch", { verified: false });
  let plan = "light";
  const asked: Record<string, unknown>[] = [];
  await serve(page, () => subscribed(plan), (body) => {
    asked.push(body);
    plan = "creator";
    return { plan: "creator", scheduledPlan: null, charged: 20000 };
  });
  await login(page, user, "/dashboard/plan?locale=ko");

  await page.getByRole("button", { name: "Creator로 업그레이드" }).click();
  const dialog = page.getByRole("dialog", { name: "Creator로 업그레이드" });
  await expect(dialog).toContainText("오늘 20,000원을 결제하면 Creator로 즉시 바뀌어요");
  await expect(dialog).toContainText("추가 120분은");
  await expect(dialog).toContainText("10월 31일까지");
  await expect(dialog).toContainText("다음 정기 결제일은 2026년 11월 1일이에요");
  // Refunds: the difference goes with the period's payment (2026-10-01), same band.
  await expect(dialog).toContainText("이번 기간 구독 결제(2026년 10월 1일)와 같은 환불 기준을 따라요");
  await expect(dialog).toContainText("7일 이내 전액, 14일 이내 50%");
  await dialog.getByRole("button", { name: "20,000원 결제하고 업그레이드" }).click();

  await expect(page.getByText("Creator로 바꿨어요")).toBeVisible();
  expect(asked).toEqual([{ newPlanId: "creator", interval: "month", amount: 20000 }]);
});

test("Creator to Light waits for the renewal, and the current plan's card takes it back", async ({ page, request }) => {
  const user = await account(request, "switch", { verified: false });
  let scheduled: string | null = null;
  const asked: Record<string, unknown>[] = [];
  await serve(page, () => subscribed("creator", scheduled), (body) => {
    asked.push(body);
    scheduled = body.newPlanId === "light" ? "light" : null;
    return { plan: "creator", scheduledPlan: scheduled };
  });
  await login(page, user, "/dashboard/plan?locale=ko");

  await page.getByRole("button", { name: "다음 결제일부터 변경" }).click();
  const dialog = page.getByRole("dialog", { name: "다음 결제일부터 Light로 변경" });
  await expect(dialog).toContainText("Creator 권한과 남은 처리량을 그대로");
  await expect(dialog).toContainText("Light 29,900원을 결제하고 180분을 새로 드려요");
  await expect(dialog).toContainText("이번 결제분이 환불되지는 않아요");
  await dialog.getByRole("button", { name: "변경 예약" }).click();

  // Scheduled: said under the plan name, and the Light card is no longer a button to press.
  // (The toast ends with a full stop; the line under the plan name does not.)
  await expect(page.getByText(/부터 Light로 바뀌어요$/)).toBeVisible();
  await expect(page.getByRole("button", { name: /부터 적용/ })).toBeDisabled();
  await page.getByRole("button", { name: "Creator 계속 이용" }).click();
  await expect(page.getByText("Creator를 계속 이용해요")).toBeVisible();
  expect(asked).toEqual([
    { newPlanId: "light", interval: "month" },
    { newPlanId: "creator", interval: "month" },
  ]);
});
