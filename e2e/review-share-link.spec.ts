import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { account, api, join, json, open, paidTeam, password, upload, videoReady } from "./helpers";

test("a lead shares a review with an outsider by link; the outsider signs in, comments, and loses it on revoke", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const [owner, lead, outsider] = await Promise.all(["owner", "lead", "outsider"].map((l) => account(request, l)));
  const team = await paidTeam(request, owner, "공유 링크 인수");
  join(team, lead);
  const projectId = (await json(request.post(`${api}/v2/workspaces/${team}/b2b/projects`, { headers: lead.headers, data: { requestKey: randomUUID(), name: "브랜드 필름" } }))).project.id as string;
  const root = `${api}/v2/workspaces/${team}/b2b/projects/${projectId}`;

  // The lead publishes a cut the way the app does; it becomes a review once its copy is ready.
  const uploadId = await upload(request, lead, team, projectId, "cut-v1.mp4", { kind: "output" });
  await expect.poll(async () => (await json(request.get(`${root}/files`, { headers: lead.headers }))).versions.length, { timeout: 90_000 }).toBe(1);
  const version = (await json(request.get(`${root}/files`, { headers: lead.headers }))).versions[0];
  const list = await json(request.get(`${root}/publications`, { headers: lead.headers }));
  const registered = await request.post(`${root}/publications`, { headers: lead.headers, data: {
    requestKey: randomUUID(), participationId: list.currentParticipationId, originWorkId: "local-work", originResultId: "render-one", originRequestId: null,
    basisRevision: list.projectRevision, uploadId, title: "메인 컷", generatedAt: new Date().toISOString(), sha256: version.sha256, size: version.size,
  } });
  expect(registered.status(), await registered.text()).toBe(201);
  await expect.poll(async () => (await json(request.get(`${root}/reviews`, { headers: lead.headers }))).reviews.length, { timeout: 120_000 }).toBe(1);
  const reviewId = (await json(request.get(`${root}/reviews`, { headers: lead.headers }))).reviews[0].id as string;
  await expect.poll(async () => (await json(request.get(`${root}/reviews/${reviewId}`, { headers: lead.headers }))).preview.state, { timeout: 120_000 }).toBe("ready");

  // The lead shares it with the outsider: seven days by default, no download.
  const L = await open(browser, lead, `/dashboard/workspaces/${team}/projects/${projectId}/reviews/${reviewId}`);
  await L.page.getByRole("button", { name: "공유", exact: true }).click();
  await L.page.getByLabel("공유받을 사람 이메일(쉼표·줄바꿈 구분, 최대 20명)", { exact: true }).fill(outsider.email);
  await L.page.getByRole("button", { name: "공유하기", exact: true }).click();
  const linkBox = L.page.getByLabel("공유 링크", { exact: true });
  await expect(linkBox).toBeVisible();
  const link = await linkBox.inputValue();
  // The expiry is not on screen.
  const [share] = (await json(request.get(`${root}/reviews/${reviewId}/shares`, { headers: lead.headers }))).shares;
  expect(Math.round((Date.parse(share.expiresAt) - Date.now()) / 86_400_000)).toBe(7);

  // Signed out, the link asks for a sign-in and then opens the shared review, token gone from the address.
  const context = await browser.newContext({ locale: "ko-KR" });
  const V = await context.newPage();
  await V.goto(link);
  await V.getByLabel("이메일", { exact: true }).fill(outsider.email);
  await V.getByLabel("비밀번호", { exact: true }).fill(password);
  await V.getByRole("button", { name: "계속하기", exact: true }).click();
  await V.waitForURL(/\/dashboard\/review-shares\//, { timeout: 30_000 });
  await expect(V.getByRole("heading", { name: "메인 컷", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(V.getByText("이 링크로 프로젝트의 다른 자료·요청·검토에는 들어갈 수 없습니다", { exact: false })).toBeVisible();
  expect(V.url()).not.toContain("#t=");
  await videoReady(V);
  await expect(V.getByRole("button", { name: /원본 받기/ })).toHaveCount(0);
  await V.getByRole("textbox", { name: "코멘트 내용", exact: true }).fill("클라이언트 의견: 로고가 늦게 나옵니다");
  await V.getByRole("button", { name: "코멘트 남기기", exact: true }).click();
  await expect(V.getByText("클라이언트 의견: 로고가 늦게 나옵니다", { exact: true })).toBeVisible();

  // The lead revokes the link; the outsider's next visit says it has ended.
  await L.page.reload();
  await L.page.getByRole("button", { name: "공유", exact: true }).click();
  await L.page.getByRole("button", { name: "공유 회수", exact: true }).click();
  await expect(L.page.getByText(/회수됨/).first()).toBeVisible();
  await V.reload();
  await expect(V.getByText("이 공유 접근은 종료되었습니다", { exact: false })).toBeVisible();
  await Promise.all([L.close(), context.close()]);
});
