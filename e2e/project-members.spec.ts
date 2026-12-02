import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { api, account, fixture, invitationLink, join, login, open, enrolledTeam } from "./helpers";

test("an editor's private project: the owner joins by invitation and edits it; removal and expiry take it away", async ({ page, request, browser }) => {
  const owner = await account(request, "b2b-owner");
  const editor = await account(request, "b2b-editor");
  const teamId = await enrolledTeam(request, owner);
  const base = `/dashboard/workspaces/${teamId}`;
  const title = (p: typeof page) => p.getByRole("heading", { name: "Private B2B project", exact: true });
  const brief = "Edited by the owner";

  // Before the first period is applied the team has no projects menu.
  await login(page, owner, base);
  await expect(page.getByText("첫 이용권 반영 전에는 이용기간이 시작되지 않습니다.", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "프로젝트", exact: true })).toHaveCount(0);

  fixture("b2b-test-fixture.cjs", { workspaceId: teamId, action: "activate" });
  join(teamId, editor);
  // Projects come from the app; the API stands in for that first share.
  const created = await request.post(`${api}/v2/workspaces/${teamId}/b2b/projects`, {
    headers: editor.headers,
    data: { requestKey: randomUUID(), name: "Private B2B project", brief: "Only invited people may see this brief", visibility: "private" },
  });
  expect(created.status()).toBe(201);
  const project = `${base}/projects/${(await created.json()).data.project.id}`;
  const E = await open(browser, editor, project);
  await expect(title(E.page)).toBeVisible();

  // Owners see every project, private ones included.
  await page.goto(`${base}/projects`);
  await expect(page.getByText("Private B2B project", { exact: true })).toBeVisible();
  await page.goto(project);
  await expect(title(page)).toBeVisible();

  // The editor invites the owner from the project's 멤버 screen; the owner accepts from the mail.
  await E.page.getByRole("link", { name: "멤버", exact: true }).click();
  await E.page.getByRole("button", { name: "초대", exact: true }).click();
  await E.page.getByLabel("초대 이메일", { exact: true }).fill(owner.email);
  await E.page.getByLabel("참여 구분", { exact: true }).selectOption("internal");
  await E.page.getByRole("button", { name: "초대 보내기", exact: true }).click();
  await page.goto(await invitationLink(request, owner.email));
  await page.getByRole("button", { name: "초대 수락", exact: true }).click();
  await expect(title(page)).toBeVisible();
  await E.page.reload();
  await expect(E.page.locator("main").getByText(owner.email, { exact: true })).toBeVisible();

  // The owner rewrites the brief in the project's settings.
  await page.reload();
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await page.getByLabel("작업 개요", { exact: true }).fill(brief);
  await page.getByRole("button", { name: "변경 저장", exact: true }).click();
  await expect(page.getByText(brief, { exact: true })).toBeVisible();

  // Removed from the team, the editor loses the project at once.
  fixture("b2b-test-fixture.cjs", { workspaceId: teamId, action: "remove", userId: editor.id });
  await E.page.reload();
  await expect(E.page.locator("main [role=alert]")).toBeVisible();
  await expect(E.page.getByText("Private B2B project", { exact: true })).toHaveCount(0);

  // Once the period ends the owner can still read the project but not change it.
  fixture("b2b-test-fixture.cjs", { workspaceId: teamId, action: "expire" });
  await page.reload();
  await expect(page.getByRole("button", { name: "설정", exact: true })).toHaveCount(0);
  await expect(page.getByText(brief, { exact: true })).toBeVisible();

  // Thirty days after the period ended, reading stops too (the backend's "recovery" state).
  fixture("b2b-test-fixture.cjs", { workspaceId: teamId, action: "recover" });
  await page.reload();
  await expect(page.locator("main [role=alert]")).toBeVisible();
  await expect(page.getByText(brief, { exact: true })).toHaveCount(0);
  await E.close();
});
