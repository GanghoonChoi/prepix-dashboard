import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { api, account, fixture, invitationLink, json, login, open, enrolledTeam } from "./helpers";

test("a guest invited to one project sees only that project, is suspended and reactivated, then leaves", async ({ page, request, browser }) => {
  const owner = await account(request, "b2b-scope-owner");
  const guest = await account(request, "b2b-scope-guest");
  const teamName = `B2B scope ${randomUUID().slice(0, 6)}`;
  const teamId = await enrolledTeam(request, owner, teamName);
  fixture("b2b-test-fixture.cjs", { workspaceId: teamId, action: "activate" });
  const endpoint = `${api}/v2/workspaces/${teamId}/b2b`;
  const shared = (await json(request.post(`${endpoint}/projects`, { headers: owner.headers, data: { requestKey: randomUUID(), name: "External scope only" } }))).project.id as string;
  await request.post(`${endpoint}/projects`, { headers: owner.headers, data: { requestKey: randomUUID(), name: "Unshared owner project" } });
  const base = `/dashboard/workspaces/${teamId}`;

  // The owner invites the guest as a viewer from the project's 멤버 screen.
  await login(page, owner, `${base}/projects/${shared}/people`);
  await page.getByRole("button", { name: "초대", exact: true }).click();
  await page.getByLabel("초대 이메일", { exact: true }).fill(guest.email);
  await page.getByLabel("초대 역할", { exact: true }).selectOption("reviewer");
  await page.getByRole("button", { name: "초대 보내기", exact: true }).click();
  const link = await invitationLink(request, guest.email);

  // The link opened by another account says so and names neither team nor project.
  await page.goto(link);
  await expect(page.locator("main [role=alert]")).toContainText("초대받은 이메일");
  await expect(page.getByRole("heading", { name: teamName, exact: true })).toHaveCount(0);
  await expect(page.getByText("External scope only", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/초대 이메일.*\*\*\*/)).toBeVisible();

  // The guest accepts on screen (viewer, no download) and sees that project and nothing else.
  const G = await open(browser, guest, "/dashboard/workspaces");
  await G.page.goto(link);
  await expect(G.page.getByText("뷰어", { exact: true })).toBeVisible();
  await expect(G.page.getByText("허용되지 않음", { exact: true })).toBeVisible();
  await G.page.getByRole("button", { name: "초대 수락", exact: true }).click();
  await expect(G.page.getByRole("heading", { name: "External scope only", exact: true })).toBeVisible();
  await G.page.goto(`${base}/projects`);
  await expect(G.page.getByText("External scope only", { exact: true })).toBeVisible();
  await expect(G.page.getByText("Unshared owner project", { exact: true })).toHaveCount(0);
  await G.page.goto(`${base}/members`);
  await expect(G.page.locator("main [role=alert]")).toBeVisible();
  await expect(G.page.getByText(owner.email, { exact: true })).toHaveCount(0);

  // The owner gives the guest billing permission from the row's menu.
  await page.goto(`${base}/members`);
  const guestRow = page.locator(`[data-person="${guest.email}"]`);
  await guestRow.getByRole("button", { name: /작업$/ }).click();
  await page.getByRole("menuitem", { name: "결제 권한 주기", exact: true }).click();
  await expect(guestRow.getByText("결제 권한", { exact: true })).toBeVisible();

  // Suspension left the people table but the server keeps it; the API stands in.
  const { revision } = (await json(request.get(`${endpoint}/members`, { headers: owner.headers }))).people.find((p: { userId: string }) => p.userId === guest.id);
  const suspended = await request.post(`${endpoint}/members/${guest.id}/action`, {
    headers: owner.headers,
    data: { requestKey: randomUUID(), revision, action: "suspend", reason: "Immediately suspend external access" },
  });
  expect(suspended.status(), await suspended.text()).toBe(201);
  await page.reload();
  await expect(guestRow.getByText("정지됨", { exact: true })).toBeVisible();
  await G.page.goto(`${base}/projects/${shared}`);
  await expect(G.page.locator("main [role=alert]")).toBeVisible();
  await expect(G.page.getByRole("heading", { name: "External scope only", exact: true })).toHaveCount(0);

  // Reactivation brings the guest back without billing permission.
  await guestRow.getByRole("button", { name: /작업$/ }).click();
  await page.getByRole("menuitem", { name: "다시 활성화", exact: true }).click();
  await expect(guestRow.getByText("정지됨", { exact: true })).toHaveCount(0);
  await expect(guestRow.getByText("결제 권한", { exact: true })).toHaveCount(0);

  await G.page.goto(base);
  await G.page.getByRole("button", { name: "팀 나가기", exact: true }).click();
  await G.page.getByRole("button", { name: "팀 탈퇴 확인", exact: true }).click();
  await expect(G.page).toHaveURL(/\/dashboard\/workspaces(?:$|\?)/);
  await G.close();
});
