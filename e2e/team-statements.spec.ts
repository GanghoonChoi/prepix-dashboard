import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { account, api, fixture, harnessEnv, invite, json, login, open, paidTeam, team } from "./helpers";

// 월 이용명세서. Purchases and issued statements are made by the backend's
// fixtures (fake provider) in the harness's test database.
const kstMonth = (instant: number) => new Date(instant + 9 * 3600000).toISOString().slice(0, 7);
/** The paid fixture with its clock at `at`: a first month bought in the past. */
function purchaseAt(workspaceId: string, at: string) {
  // The fixtures fall back to a shared database when unset.
  harnessEnv("WORKSPACES_TEST_DATABASE_URL");
  const scripts = resolve(process.env.B2B_E2E_FIXTURE_DIR ?? "../prepix-backend/backend/scripts");
  execFileSync(
    process.execPath,
    ["-r", `${scripts}/fixtures/fixed-clock.cjs`, `${scripts}/b2b-paid-test-fixture.cjs`, JSON.stringify({ workspaceId, action: "purchase", target: "initial" })],
    { encoding: "utf8", timeout: 30_000, env: { ...process.env, B2B_FIXTURE_CLOCK: at } },
  );
}

test("owner issues a past month's statement, downloads a PDF matching its hash, and sees a late payment as revision 2", async ({ page, request }, testInfo) => {
  test.setTimeout(120_000);
  const owner = await account(request, "statement-owner");
  // A purchase two KST months ago: that month is closed and due today.
  const past = await team(request, owner);
  const civil = new Date(Date.now() + 9 * 3600000);
  const pastAt = new Date(Date.UTC(civil.getUTCFullYear(), civil.getUTCMonth() - 2, 15, 3, 0, 0)).toISOString();
  const month = kstMonth(Date.parse(pastAt));
  purchaseAt(past, pastAt);

  await login(page, owner, `/dashboard/workspaces/${past}/statements`);
  const row = page.getByRole("link", { name: new RegExp(`${month.slice(0, 4)}년 ${Number(month.slice(5))}월`) });
  await expect(row).toContainText("발행 대기");
  await expect(page.getByText(/세금계산서가 아닙니다/)).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/statements/${month}$`));
  await page.getByRole("button", { name: "명세 발행 요청", exact: true }).click();
  await expect(page.getByText("revision 1 ·", { exact: false })).toBeVisible();

  // Download, then check the saved file against the issued hash ourselves.
  const issued = (await json(request.get(`${api}/v2/workspaces/${past}/b2b/statements/${month}`, { headers: owner.headers }))).revisions[0];
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF 받기" }).first().click();
  const file = await download;
  const saved = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(saved);
  expect(createHash("sha256").update(readFileSync(saved)).digest("hex")).toBe(issued.pdf.sha256);
  await expect(page.getByText("SHA-256 일치 확인")).toBeVisible();

  // A payment confirmed after this month's statement was issued: a second, corrected revision.
  const current = await paidTeam(request, owner);
  const thisMonth = kstMonth(Date.now());
  fixture("b2b-statement-test-fixture.cjs", { workspaceId: current, month: thisMonth });
  const periodId = (await json(request.get(`${api}/v2/workspaces/${current}/b2b/commerce`, { headers: owner.headers }))).currentPeriod.id;
  fixture("b2b-paid-test-fixture.cjs", { workspaceId: current, action: "purchase", target: "current", sourcePeriodId: periodId });
  fixture("b2b-statement-test-fixture.cjs", { workspaceId: current, month: thisMonth });
  await page.goto(`/dashboard/workspaces/${current}/statements/${thisMonth}`);
  await expect(page.getByText("revision 2 · 정정본", { exact: false })).toBeVisible();
  await expect(page.getByText("늦게 확인된 수납 반영", { exact: false })).toBeVisible();
});

test("a finance delegate reads the statements until the owner revokes the right; an outsider sees none", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const [owner, finance, outsider] = await Promise.all(["statement-owner", "statement-finance", "statement-outsider"].map((l) => account(request, l)));
  const id = await paidTeam(request, owner);
  const month = kstMonth(Date.now());
  fixture("b2b-statement-test-fixture.cjs", { workspaceId: id, month });
  await invite(request, owner, id, null, finance, "internal", "producer");
  const delegate = (billingAllowed: boolean, revision: number) =>
    request.post(`${api}/v2/workspaces/${id}/b2b/members/${finance.id}`, {
      headers: owner.headers,
      data: { requestKey: randomUUID(), revision, kind: "internal", billingAllowed, reason: billingAllowed ? "재무 담당 위임" : "재무 담당 위임 종료" },
    });
  expect((await delegate(true, 0)).status()).toBe(201);
  const list = `/dashboard/workspaces/${id}/statements`;
  await login(page, finance, list);
  await expect(page.getByRole("link", { name: /확정/ })).toBeVisible();
  expect((await delegate(false, 1)).status()).toBe(201);
  await page.reload();
  // Inside main: Next's route announcer is a role=alert too.
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page.getByRole("link", { name: /확정/ })).toHaveCount(0);

  // Another account never sees this team's statement, even by direct address.
  const other = await open(browser, outsider, "/dashboard");
  await other.page.goto(`${list}/${month}`);
  await expect(other.page.getByText(/SHA-256/)).toHaveCount(0);
  await expect(other.page.getByText("revision 1", { exact: false })).toHaveCount(0);
  await other.close();
});
