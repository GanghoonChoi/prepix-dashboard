import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { account, api, invite, join, json, open, paidTeam, upload, videoReady } from "./helpers";

async function seek(page: Page, seconds: number) {
  const video = page.locator("video");
  await video.evaluate((v: HTMLVideoElement, t) => { v.currentTime = t; }, seconds);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(seconds - 0.1);
}

test("a lead reviews a cut with chosen people: comments, memo, approval, a wider audience, then V2", async ({ browser, request }) => {
  test.setTimeout(300_000);
  const [owner, lead, producer, client] = await Promise.all(["owner", "lead", "producer", "client"].map((l) => account(request, l)));
  const team = await paidTeam(request, owner, "검토 인수");
  join(team, lead);
  join(team, producer);
  const projectId = (await json(request.post(`${api}/v2/workspaces/${team}/b2b/projects`, { headers: lead.headers, data: { requestKey: randomUUID(), name: "브랜드 영상", visibility: "private" } }))).project.id as string;
  await invite(request, lead, team, projectId, producer, "internal", "producer");
  await invite(request, lead, team, projectId, client, "external", "reviewer");
  const base = `/dashboard/workspaces/${team}/projects/${projectId}`;
  const root = `${api}/v2/workspaces/${team}/b2b/projects/${projectId}`;
  const versions = async () => (await json(request.get(`${root}/files`, { headers: producer.headers }))).versions as { id: string; assetId: string }[];

  // The producer stores the cut and lets the lead read it; its review copy is made on arrival.
  await upload(request, producer, team, projectId, "cut-v1.mp4");
  await expect.poll(async () => (await versions()).length, { timeout: 60_000 }).toBe(1);
  const [v1] = await versions();
  expect((await request.post(`${root}/assets/${v1.assetId}/permissions`, { headers: producer.headers, data: { requestKey: randomUUID(), revision: 0, userId: lead.id, canDownload: false, canUseForAi: false, reason: "Lead reviews the cut" } })).status()).toBe(201);
  await expect.poll(async () => (await json(request.get(`${root}/review-previews?versionId=${v1.id}`, { headers: lead.headers }))).preview.state, { timeout: 120_000 }).toBe("ready");

  // The lead plays it before publishing and starts a review for the producer only.
  const L = await open(browser, lead, `${base}/reviews`);
  await L.page.getByRole("button", { name: "새 검토", exact: true }).click();
  await L.page.getByLabel("검토 제목", { exact: true }).fill("1차 편집 검토");
  await L.page.getByRole("radio", { name: /cut-v1\.mp4 · V1/ }).check();
  await expect(L.page.getByText("검토본 준비됨", { exact: true })).toBeVisible();
  await L.page.getByRole("button", { name: "공개 전 재생", exact: true }).click();
  await videoReady(L.page);
  await L.page.locator("video").evaluate((v: HTMLVideoElement) => v.play());
  await L.page.getByRole("radio", { name: "선택한 사람만", exact: true }).check();
  await L.page.getByRole("checkbox", { name: "producer · 편집자", exact: true }).check();
  await L.page.getByRole("button", { name: "이 버전으로 검토 시작", exact: true }).click();
  await expect(L.page.getByRole("heading", { name: "1차 편집 검토", exact: true })).toBeVisible();
  const reviewUrl = new URL(L.page.url()).pathname;
  await videoReady(L.page);

  // The client is not in the audience: for them the review does not exist.
  const C = await open(browser, client, reviewUrl);
  await expect(C.page.getByText("검토를 찾을 수 없거나 볼 수 있는 범위가 아닙니다.", { exact: true })).toBeVisible({ timeout: 30_000 });

  // The producer marks a range at the playhead and comments on it; the timecode seeks back.
  const P = await open(browser, producer, reviewUrl);
  await videoReady(P.page);
  await seek(P.page, 1.5);
  await P.page.getByRole("button", { name: "현재 위치를 시작으로", exact: true }).click();
  await seek(P.page, 3.2);
  await P.page.getByRole("button", { name: "현재 위치를 끝으로", exact: true }).click();
  await P.page.getByRole("textbox", { name: "코멘트 내용", exact: true }).fill("여기 무음 구간을 줄여 주세요");
  await P.page.getByRole("button", { name: "코멘트 남기기", exact: true }).click();
  const comment = P.page.getByRole("listitem").filter({ hasText: "여기 무음 구간을 줄여 주세요" });
  await expect(comment).toBeVisible();
  await P.page.getByRole("button", { name: /^00:00:01\.\d{3} – 00:00:03\.\d{3}$/ }).click();
  await expect.poll(() => P.page.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(1.5, 0);

  // Resolved, it moves under 해결됨; reopened, it is a request again.
  const filter = P.page.getByRole("group", { name: "코멘트 보기", exact: true });
  await comment.getByRole("button", { name: "해결로 표시", exact: true }).click();
  await filter.getByRole("button", { name: "해결됨 1", exact: true }).click();
  await expect(comment).toContainText("님이 해결함");
  await comment.getByRole("button", { name: "요청으로 되돌리기", exact: true }).click();
  await expect(filter.getByRole("button", { name: "요청 1", exact: true })).toBeVisible();

  // The lead writes a memo on V1; the producer reads it but cannot change it.
  await L.page.getByRole("button", { name: "V1에 메모 남기기", exact: true }).click();
  await L.page.getByRole("textbox", { name: "V1 메모", exact: true }).fill("컬러 1차 보정 반영");
  await L.page.getByRole("button", { name: "메모 저장", exact: true }).click();
  await expect(L.page.getByRole("region", { name: "V1 메모", exact: true })).toContainText("컬러 1차 보정 반영");
  await P.page.reload();
  await expect(P.page.getByRole("region", { name: "V1 메모", exact: true })).toContainText("컬러 1차 보정 반영");
  await expect(P.page.getByRole("button", { name: "메모 수정", exact: true })).toHaveCount(0);

  // The lead approves, then takes the approval back.
  await L.page.getByRole("button", { name: "승인", exact: true }).click();
  await expect(L.page.getByText("승인됨", { exact: true })).toBeVisible();
  await L.page.getByRole("button", { name: "더보기", exact: true }).click();
  await L.page.getByRole("menuitem", { name: "승인 취소", exact: true }).click();
  await expect(L.page.getByRole("button", { name: "승인", exact: true })).toBeVisible();
  await expect(L.page.getByText("승인됨", { exact: true })).toHaveCount(0);

  // Adding the client opens round 2, which the client now sees.
  await L.page.getByRole("button", { name: "더보기", exact: true }).click();
  await L.page.getByRole("menuitem", { name: "고급 설정", exact: true }).click();
  const audience = L.page.getByRole("heading", { name: "검토 대상 변경", exact: true }).locator("..");
  await expect(audience.getByRole("radio", { name: "선택한 사람만", exact: true })).toBeChecked({ timeout: 30_000 });
  await audience.getByRole("checkbox", { name: "client · 뷰어", exact: true }).check();
  await audience.getByRole("button", { name: "대상을 확정하고 새 회차 공개", exact: true }).click();
  await expect(L.page.getByText(/V1 · 회차 2/)).toBeVisible({ timeout: 30_000 });
  await C.page.reload();
  await expect(C.page.getByText(/V1 · 회차 2/)).toBeVisible({ timeout: 30_000 });

  // V2 replaces V1 for the same people (round 3); the V1 round stays, read-only.
  await upload(request, producer, team, projectId, "cut-v2.mp4", { newVersionOf: "cut-v1.mp4" });
  await expect.poll(async () => (await versions()).length, { timeout: 60_000 }).toBe(2);
  await L.page.reload();
  await L.page.getByRole("button", { name: "더보기", exact: true }).click();
  await L.page.getByRole("menuitem", { name: "고급 설정", exact: true }).click();
  await L.page.getByRole("button", { name: "버전 선택", exact: true }).click();
  await L.page.getByRole("radio", { name: /· V2$/ }).check();
  await expect(L.page.getByText("검토본 준비됨", { exact: true })).toBeVisible({ timeout: 120_000 });
  const replacing = L.page.getByRole("heading", { name: "새 영상 버전으로 교체", exact: true }).locator("..");
  await replacing.getByRole("radio", { name: "선택한 사람만", exact: true }).check();
  await replacing.getByRole("checkbox", { name: "producer · 편집자", exact: true }).check();
  await replacing.getByRole("checkbox", { name: "client · 뷰어", exact: true }).check();
  await L.page.getByRole("button", { name: "이 버전으로 교체", exact: true }).click();
  await expect(L.page.getByText(/V2 · 회차 3/)).toBeVisible();
  // Two earlier rounds share the label; the first one listed is round 2.
  await L.page.getByRole("combobox", { name: "버전", exact: true }).selectOption({ label: "V1 · 이전 검토" });
  await expect(L.page.getByText("이전 검토(읽기 전용)", { exact: false })).toBeVisible();
  await expect(L.page.getByRole("button", { name: "코멘트 남기기", exact: true })).toHaveCount(0);

  // The client's home lists the video waiting on them.
  await C.page.goto(`/dashboard/workspaces/${team}`);
  await C.page.waitForURL((url) => url.pathname === `/dashboard/workspaces/${team}/projects`);
  await expect(C.page.getByRole("heading", { name: /^확인할 영상/ })).toBeVisible();
  await expect(C.page.getByText("1차 편집 검토", { exact: true })).toBeVisible();
  await Promise.all([L, C, P].map((v) => v.close()));
});
