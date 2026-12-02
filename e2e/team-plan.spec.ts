import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { account, api, harnessEnv, invite, json, login, team, section, buyer } from "./helpers";

// 플랜과 결제 after the first payment. Every charge goes to the harness's PG double.
const double = harnessEnv("B2B_E2E_PG_DOUBLE_URL");

/**
 * A new owner pays the first month at the checkout: one consent turns on the
 * monthly renewal and 멤버 추가 자동결제 with the card. Ends on the plan page.
 */
async function paidWithCard(page: Page, request: APIRequestContext) {
  const owner = await account(request, "plan-owner");
  const id = await team(request, owner);
  const base = `${api}/v2/workspaces/${id}/b2b`;
  await login(page, owner, `/dashboard/workspaces/${id}/plan`);
  const checkout = page.getByTestId("business-checkout");
  await checkout.getByRole("checkbox", { name: "매월 결제일과 멤버를 추가할 때 등록한 카드로 자동결제하는 데 동의합니다." }).check();
  await checkout.getByRole("button", { name: /카드 등록하고 .*원 결제/ }).click();
  await page.waitForURL(`${double}/billing-auth?**`);
  await page.getByRole("link", { name: "카드 등록 완료" }).click();
  await page.waitForURL(`**/plan?registration=**`);
  await expect.poll(async () => (await json(request.get(`${base}/commerce/orders`, { headers: owner.headers }))).items[0]?.state, { timeout: 60_000 }).toBe("applied");
  await page.goto(`/dashboard/workspaces/${id}/plan`);
  return { owner, id, base, plan: section(page, "Business") };
}

test("owner adds editors and storage: seats are bought by themselves, storage is charged and added at once", async ({ page, request }) => {
  test.setTimeout(180_000);
  const { owner, id, base, plan } = await paidWithCard(page, request);
  const h = owner.headers;
  await expect(plan).toContainText("1석");
  await expect(plan).toContainText("남은 기간만큼 바로 자동결제");

  // Every additional editor is bought a seat above the one-seat minimum.
  for (let i = 0; i < 3; i++) await invite(request, owner, id, null, await account(request, `plan-ed${i}`), "internal", "producer");
  await expect.poll(async () => (await json(request.get(`${base}/members`, { headers: h }))).seats, { timeout: 90_000, intervals: [2000] }).toEqual({ capacity: 4, assigned: 4, waiting: 0 });
  await page.reload();
  await expect(plan).toContainText("4석");
  const payments = section(page, "결제 내역");
  await expect(payments).toContainText("현재 기간 추가");
  await expect(payments).toContainText("첫 한 달");

  // Full-price storage, with payment confirmation and immediate capacity.
  const storage = section(page, "추가 저장공간");
  await expect(storage).toContainText("100GB당 5,800원");
  await storage.getByRole("button", { name: "구매 내용 확인" }).click();
  await expect(storage).toContainText("6,380원 결제 (VAT 포함)");
  await storage.getByRole("button", { name: "6,380원 결제에 동의" }).click();
  await expect(storage.getByRole("status")).toContainText("저장공간을 추가했어요");
  expect((await json(request.get(`${api}/v2/workspaces/${id}/overview`, { headers: h }))).storage.limit).toBe(3.1e12);
  await storage.getByLabel("갱신 방식", { exact: true }).selectOption("automatic");
  await storage.getByRole("button", { name: "구매 내용 확인" }).click();
  await storage.getByRole("button", { name: "6,380원 결제에 동의" }).click();
  await expect(storage).toContainText("매월 추가 100GB");
  expect((await json(request.get(`${api}/v2/workspaces/${id}/overview`, { headers: h }))).storage.limit).toBe(3.2e12);
  // A reduction waits for the renewal: capacity stays, the next renewal buys none.
  await storage.getByRole("button", { name: "다음 갱신일부터 축소" }).click();
  await expect(storage.getByRole("status")).toContainText("다음 Business 갱신일부터 변경돼요");
  expect((await json(request.get(`${api}/v2/workspaces/${id}/overview`, { headers: h }))).storage.limit).toBe(3.2e12);
  expect((await json(request.get(`${base}/billing`, { headers: h }))).renewal.storagePacks).toBe(0);
});

test("owner enters and edits the invoice details and changes the card", async ({ page, request }) => {
  test.setTimeout(120_000);
  await paidWithCard(page, request);
  const invoice = section(page, "세금계산서 정보");
  await expect(invoice).toContainText("아직 입력하지 않았어요.");
  await invoice.getByRole("button", { name: "입력", exact: true }).click();
  const add = page.getByRole("dialog", { name: "세금계산서 정보" });
  await add.getByLabel("상호", { exact: true }).fill(buyer.businessName);
  await add.getByLabel("사업자등록번호", { exact: true }).fill(buyer.businessRegistrationNumber);
  await add.getByLabel("대표자", { exact: true }).fill(buyer.representative);
  await add.getByLabel("사업장 주소", { exact: true }).fill(buyer.address);
  await add.getByLabel("세금계산서 이메일", { exact: true }).fill(buyer.receiptEmail);
  await add.getByLabel("담당자 이름", { exact: true }).fill(buyer.contactName);
  await add.getByLabel("담당자 연락처", { exact: true }).fill(buyer.contactPhone);
  await add.getByRole("button", { name: "저장", exact: true }).click();
  await expect(add).toHaveCount(0);
  await expect(invoice).toContainText("invoice@example.test");
  await invoice.getByRole("button", { name: "수정", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "세금계산서 정보" });
  await expect(edit.getByLabel("담당자 연락처", { exact: true })).toHaveValue("010-1234-5678");
  await edit.getByLabel("담당자 연락처", { exact: true }).fill("02 123 4567");
  await edit.getByRole("button", { name: "저장", exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(invoice).toContainText("02-123-4567");

  // The card changes through the same window, back to this page.
  await section(page, "결제 수단").getByRole("button", { name: "변경", exact: true }).click();
  const change = page.getByRole("dialog", { name: "카드 변경" });
  await change.getByRole("checkbox").check();
  await change.getByRole("button", { name: "카드 입력", exact: true }).click();
  await page.waitForURL(`${double}/billing-auth?**`);
  await page.getByRole("link", { name: "카드 등록 완료" }).click();
  await page.waitForURL(`**/plan?registration=**`);
  await expect(page.getByText("카드를 등록했어요.")).toBeVisible({ timeout: 30_000 });
});

test("owner cancels the subscription and resumes it with consent; the monthly statements are a link away", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { plan } = await paidWithCard(page, request);
  // 해지: the period stays, the next payment does not happen.
  await page.getByRole("region", { name: "구독 해지" }).getByRole("button", { name: "구독 해지" }).click();
  const cancel = page.getByRole("dialog", { name: "구독을 해지할까요?" });
  await cancel.getByRole("button", { name: "구독 해지", exact: true }).click();
  await expect(cancel).toHaveCount(0);
  await expect(plan).toContainText("해지 예정");
  await expect(plan).toContainText("자동결제가 꺼져 있어요.");
  await plan.getByRole("button", { name: "구독 다시 시작" }).click();
  const resume = page.getByRole("dialog", { name: "구독 다시 시작" });
  const go = resume.getByRole("button", { name: "다시 시작", exact: true });
  await expect(go).toBeDisabled();
  await resume.getByRole("checkbox").check();
  await go.click();
  await expect(resume).toHaveCount(0);
  // Renewal and 멤버 추가 자동결제 are back on.
  await expect(plan).toContainText("남은 기간만큼 바로 자동결제");

  await section(page, "결제 내역").getByRole("link", { name: "월 이용명세서" }).click();
  await expect(page.getByRole("heading", { name: "월 이용명세서" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: /플랜과 결제/ })).toBeVisible();
});
