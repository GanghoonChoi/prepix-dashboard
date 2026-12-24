import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { account, api, invite, join, json, open, paidTeam, upload } from "./helpers";

test("a viewer sees team-wide projects, not private ones; the lead narrows a project away from them and widens it back", async ({ browser, request }) => {
  test.setTimeout(90_000);
  const [owner, lead, member] = await Promise.all(["tv-owner", "tv-lead", "tv-member"].map((l) => account(request, l)));
  const team = await paidTeam(request, owner, "팀 공개 인수");
  join(team, lead);
  // A team viewer (team role "reviewer") reads team-wide projects without taking part.
  await invite(request, owner, team, null, member, "internal", "reviewer");
  const home = `/dashboard/workspaces/${team}`;
  const teamName = "팀 공개 브랜드 영상", secretName = "비밀 런칭 영상";
  const projectId = (await json(request.post(`${api}/v2/workspaces/${team}/b2b/projects`, { headers: lead.headers, data: { requestKey: randomUUID(), name: teamName } }))).project.id as string;
  const secretId = (await json(request.post(`${api}/v2/workspaces/${team}/b2b/projects`, { headers: lead.headers, data: { requestKey: randomUUID(), name: secretName, visibility: "private" } }))).project.id as string;
  const base = `${home}/projects/${projectId}`;

  // The owner sees every project, the private one too.
  const O = await open(browser, owner, `${home}/projects`);
  await expect(O.page.getByRole("link", { name: new RegExp(teamName) })).toBeVisible({ timeout: 30_000 });
  await expect(O.page.getByRole("link", { name: new RegExp(secretName) })).toBeVisible();
  await O.close();

  // The viewer's home is the project list: the team-wide project, not the private one.
  const M = await open(browser, member, home);
  await M.page.waitForURL((url) => url.pathname === `${home}/projects`);
  await expect(M.page.getByRole("row", { name: new RegExp(teamName) })).toContainText("뷰어", { timeout: 30_000 });
  await expect(M.page.getByText(secretName, { exact: false })).toHaveCount(0);
  await M.page.goto(`${home}/projects/${secretId}`);
  await expect(M.page.getByText("프로젝트를 찾을 수 없거나 접근 권한이 없습니다.", { exact: true })).toBeVisible();
  await M.page.goto(base);
  await expect(M.page.getByText("팀 공개 프로젝트를 열람 중입니다. 작업하려면 관리자에게 참여를 요청하세요.", { exact: true })).toBeVisible();

  // The lead makes it private: the viewer's next visit is refused and their list is empty.
  const L = await open(browser, lead, base);
  await L.page.getByRole("button", { name: "설정", exact: true }).click();
  await L.page.getByRole("button", { name: "비공개로 바꾸기", exact: true }).click();
  const narrow = L.page.getByRole("alertdialog", { name: "비공개로 바꾸기" });
  await narrow.getByRole("button", { name: "비공개로 바꾸기", exact: true }).click();
  await expect(narrow).toHaveCount(0);
  await expect(L.page.getByRole("button", { name: "팀 전체 공개로 바꾸기", exact: true })).toBeVisible();
  await M.page.reload();
  await expect(M.page.getByText("프로젝트를 찾을 수 없거나 접근 권한이 없습니다.", { exact: true })).toBeVisible();
  await M.page.goto(home);
  await M.page.waitForURL((url) => url.pathname === `${home}/projects`);
  await expect(M.page.getByText("참여한 프로젝트가 없습니다.", { exact: false })).toBeVisible({ timeout: 30_000 });

  // Team-wide again: the project is back in the viewer's list.
  await L.page.getByRole("button", { name: "팀 전체 공개로 바꾸기", exact: true }).click();
  const widen = L.page.getByRole("alertdialog", { name: "팀 전체 공개로 바꾸기" });
  await widen.getByRole("button", { name: "팀 전체 공개로 바꾸기", exact: true }).click();
  await expect(widen).toHaveCount(0);
  await expect(L.page.getByText("팀 공개", { exact: true }).first()).toBeVisible();
  await M.page.reload();
  await expect(M.page.getByRole("row", { name: new RegExp(teamName) })).toContainText("뷰어", { timeout: 30_000 });
  await Promise.all([L, M].map((v) => v.close()));
});

// An automatic publication opens a round to internal members and its own
// external maker only; another external sees a round once the lead opens one
// to them, and then only that round.
test("an external maker sees their own round; a client sees nothing until the lead opens a round to them", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const [owner, lead, vendor, client] = await Promise.all(["tvx-owner", "tvx-lead", "tvx-vendor", "tvx-client"].map((l) => account(request, l)));
  const team = await paidTeam(request, owner, "외부 공개 인수");
  join(team, lead);
  const projectId = (await json(request.post(`${api}/v2/workspaces/${team}/b2b/projects`, { headers: lead.headers, data: { requestKey: randomUUID(), name: "외주 편집 영상", visibility: "team" } }))).project.id as string;
  await invite(request, lead, team, projectId, vendor, "external", "producer");
  await invite(request, lead, team, projectId, client, "external", "reviewer");
  const base = `/dashboard/workspaces/${team}/projects/${projectId}`, root = `${api}/v2/workspaces/${team}/b2b/projects/${projectId}`;

  // The external maker publishes a cut the way the app does; round 1 opens by itself.
  const uploadId = await upload(request, vendor, team, projectId, "cut-v1.mp4", { kind: "output" });
  await expect.poll(async () => (await json(request.get(`${root}/files`, { headers: vendor.headers }))).versions.length, { timeout: 90_000 }).toBe(1);
  const version = (await json(request.get(`${root}/files`, { headers: vendor.headers }))).versions[0];
  const list = await json(request.get(`${root}/publications`, { headers: vendor.headers }));
  const registered = await request.post(`${root}/publications`, { headers: vendor.headers, data: {
    requestKey: randomUUID(), participationId: list.currentParticipationId, originWorkId: "vendor-work", originResultId: "vendor-render", originRequestId: null,
    basisRevision: list.projectRevision, uploadId, title: "외주 1차 편집본", generatedAt: new Date().toISOString(), sha256: version.sha256, size: version.size,
  } });
  expect(registered.status(), await registered.text()).toBe(201);
  await expect.poll(async () => (await json(request.get(`${root}/reviews`, { headers: lead.headers }))).reviews.length, { timeout: 120_000 }).toBe(1);
  const reviewId = (await json(request.get(`${root}/reviews`, { headers: lead.headers }))).reviews[0].id as string;

  // The maker opens their own round and has a comment on it.
  const V = await open(browser, vendor, `${base}/reviews`);
  await expect(V.page.getByRole("link", { name: /외주 1차 편집본/ })).toBeVisible({ timeout: 30_000 });
  await V.page.getByRole("link", { name: /외주 1차 편집본/ }).click();
  await expect(V.page.getByText(/V1 · 회차 1/)).toBeVisible({ timeout: 30_000 });
  const note = "외주 제작자 메모: 2초 지점 컷 확인";
  const commented = await request.post(`${root}/reviews/${reviewId}/comments`, { headers: vendor.headers, data: { requestKey: randomUUID(), round: 1, versionId: version.id, body: note, startMs: 2000, endMs: null } });
  expect(commented.status(), await commented.text()).toBe(201);
  await V.page.reload();
  await expect(V.page.getByText(note, { exact: true })).toBeVisible({ timeout: 30_000 });

  // The client sees no video in the list and no review at its address.
  const C = await open(browser, client, `${base}/reviews`);
  await expect(C.page.getByText("아직 발행된 영상이 없습니다.", { exact: true })).toBeVisible({ timeout: 30_000 });
  await C.page.goto(`${base}/reviews/${reviewId}`);
  await expect(C.page.getByText("검토를 찾을 수 없거나 볼 수 있는 범위가 아닙니다.", { exact: true })).toBeVisible({ timeout: 30_000 });

  // The lead opens round 2 to the client: the form starts from the project-wide round.
  const L = await open(browser, lead, `${base}/reviews/${reviewId}`);
  await L.page.getByRole("button", { name: "더보기", exact: true }).click();
  await L.page.getByRole("menuitem", { name: "고급 설정", exact: true }).click();
  const audience = L.page.getByRole("heading", { name: "검토 대상 변경", exact: true }).locator("..");
  await expect(audience.getByRole("radio", { name: "프로젝트 내부 전체 공개", exact: true })).toBeChecked({ timeout: 30_000 });
  await audience.getByRole("checkbox", { name: "tvx-client · 뷰어", exact: true }).check();
  await audience.getByRole("button", { name: "대상을 확정하고 새 회차 공개", exact: true }).click();
  await expect(L.page.getByText(/V1 · 회차 2/)).toBeVisible({ timeout: 30_000 });
  await expect(L.page.getByText("현재 검토 대상: 프로젝트 내부 전체 공개 · 외부 tvx-client", { exact: true })).toBeVisible();

  // The client now has that round only: no version picker, no round-1 comment.
  await C.page.goto(`${base}/reviews`);
  await expect(C.page.getByRole("link", { name: /외주 1차 편집본/ })).toBeVisible({ timeout: 30_000 });
  await C.page.getByRole("link", { name: /외주 1차 편집본/ }).click();
  await expect(C.page.getByText(/V1 · 회차 2/)).toBeVisible({ timeout: 30_000 });
  await expect(C.page.getByRole("combobox", { name: "버전", exact: true })).toHaveCount(0);
  await expect(C.page.locator("body")).not.toContainText(note);
  await Promise.all([V, C, L].map((v) => v.close()));
});
