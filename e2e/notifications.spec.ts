import { test, expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { account, api, invite, join, json, login, paidTeam, type Account } from "./helpers";

// Notices are written by a worker, so the setup waits on the unread count.
const unread = async (request: APIRequestContext, user: Account) =>
  (await json(request.get(`${api}/v2/b2b/notifications/unread`, { headers: { ...user.headers, "X-Prepix-Account-ID": user.id } }))).unreadCount as number;

test("someone assigned a request is notified and opens the project; once off the project, the old notice no longer names it", async ({ page, request }) => {
  test.setTimeout(120_000);
  const [owner, lead, ext] = await Promise.all(["notify-owner", "notify-lead", "notify-ext"].map((l) => account(request, l)));
  const team = await paidTeam(request, owner, "Notify web team");
  join(team, lead);
  const project = (await json(request.post(`${api}/v2/workspaces/${team}/b2b/projects`, { headers: lead.headers, data: { requestKey: randomUUID(), name: "Secret campaign" } }))).project.id as string;
  await invite(request, lead, team, project, ext, "external", "producer");
  await request.post(`${api}/v2/workspaces/${team}/b2b/projects/${project}/requests`, {
    headers: lead.headers,
    data: { requestKey: randomUUID(), title: "Private subtitle", body: "Deliver", assigneeId: ext.id, confirmerId: lead.id, shared: false },
  });
  await expect.poll(() => unread(request, ext), { timeout: 30_000 }).toBe(1);

  await login(page, ext, "/dashboard/notifications");
  await expect(page.getByRole("heading", { name: "알림", exact: true })).toBeVisible();
  // The bell in the page header counts what is unread.
  const bell = page.locator('header a[href="/dashboard/notifications"]').first();
  await expect(bell).toHaveAttribute("aria-label", "알림 · 읽지 않음 1개");
  const row = page.getByRole("button", { name: /요청 담당자로 지정됐어요/ });
  await expect(row).toContainText("Notify web team · Secret campaign");
  await page.getByRole("button", { name: "읽음으로" }).click();
  await expect(bell).toHaveAttribute("aria-label", "알림");
  // A request notice opens its project.
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/dashboard/workspaces/${team}/projects/${project}$`));

  // Taken off the project: the old notice loses its names and its link.
  const people = await json(request.get(`${api}/v2/workspaces/${team}/b2b/projects/${project}`, { headers: lead.headers }));
  expect(
    (await request.post(`${api}/v2/workspaces/${team}/b2b/projects/${project}/people`, {
      headers: lead.headers,
      data: { requestKey: randomUUID(), revision: people.project.revision, userId: ext.id, role: "producer", canDownload: false, remove: true, reason: "Contract ended" },
    })).status(),
  ).toBe(201);
  await expect.poll(() => unread(request, ext), { timeout: 30_000 }).toBe(1);
  await page.goto("/dashboard/notifications");
  const lost = page.getByRole("button", { name: /현재 계정으로 볼 수 없는 알림이에요/ });
  await expect(lost).toHaveCount(1);
  await expect(page.getByRole("button", { name: /한 프로젝트의 참여가 끝났어요/ })).toHaveCount(1);
  expect(await page.locator("main").innerText()).not.toContain("Secret campaign");
  await lost.click();
  await expect(page.getByText("현재 계정으로 이 내용을 열 수 없어요", { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/notifications$/);
});
