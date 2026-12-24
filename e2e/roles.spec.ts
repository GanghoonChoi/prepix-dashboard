import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { api, account, invitationLink, join, open, paidTeam } from "./helpers";

// 뷰어: like a Figma viewer. Free, no team dashboard, only the projects shared
// with them, to watch and comment.
test("the owner invites a viewer, who gets only shared projects; an editor gets home and projects", async ({ browser, request }) => {
  test.setTimeout(240_000);
  const [owner, viewer, editor] = await Promise.all(["vw-owner", "vw-viewer", "vw-editor"].map((l) => account(request, l)));
  const team = await paidTeam(request, owner);
  const project = "팀 브랜드 필름";
  await request.post(`${api}/v2/workspaces/${team}/b2b/projects`, { headers: owner.headers, data: { requestKey: randomUUID(), name: project, visibility: "team" } });
  const home = `/dashboard/workspaces/${team}`;

  // The invite dialog says a viewer takes no seat.
  const O = await open(browser, owner, `${home}/members`);
  await O.page.getByRole("button", { name: "초대", exact: true }).click();
  const form = O.page.getByRole("dialog");
  await form.getByLabel("초대 이메일", { exact: true }).fill(viewer.email);
  await form.getByLabel("초대 역할", { exact: true }).selectOption("reviewer");
  await expect(form.getByTestId("invite-seat-info")).toContainText("좌석이 필요 없어 무료");
  await form.getByRole("button", { name: "초대 보내기", exact: true }).click();
  const token = new URL(await invitationLink(request, viewer.email)).pathname.split("/").at(-1);
  expect((await request.post(`${api}/v2/b2b/invitations/${token}/accept`, { headers: viewer.headers })).status()).toBe(201);

  // The viewer lands on the shared projects, with one menu and nothing to create.
  const V = await open(browser, viewer, home);
  await V.page.waitForURL((u) => u.pathname === `${home}/projects`);
  await expect(V.page.getByRole("row", { name: new RegExp(project) })).toContainText("뷰어", { timeout: 30_000 });
  const nav = V.page.getByRole("navigation").first();
  await expect(nav.getByRole("link", { name: "프로젝트", exact: true })).toBeVisible();
  for (const name of ["홈", "멤버", "플랜과 결제", "설정"]) await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(0);
  await expect(V.page.getByRole("link", { name: "프로젝트 만들기", exact: true })).toHaveCount(0);
  for (const path of ["settings", "plan", "members", "media", "status"]) {
    await V.page.goto(`${home}/${path}`);
    await expect(V.page.getByTestId("access-denied")).toContainText("권한이 없습니다");
  }

  // The editor: home and projects; the team's management pages refuse them.
  join(team, editor);
  const E = await open(browser, editor, home);
  await E.page.waitForURL((u) => u.pathname === home);
  const editorNav = E.page.getByRole("navigation", { name: "워크스페이스 메뉴" });
  for (const name of ["홈", "프로젝트"]) await expect(editorNav.getByRole("link", { name, exact: true })).toBeVisible();
  for (const name of ["멤버", "플랜과 결제", "설정"]) await expect(editorNav.getByRole("link", { name, exact: true })).toHaveCount(0);
  for (const path of ["settings", "plan", "members"]) {
    await E.page.goto(`${home}/${path}`);
    await expect(E.page.getByTestId("access-denied")).toContainText("권한이 없습니다");
  }
  await Promise.all([O, V, E].map((v) => v.close()));
});
