import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { api, account, json, login, media, paidTeam, upload } from "./helpers";

test("the owner downloads a stored original, deletes it and restores it from 최근 삭제한 파일", async ({ page, request }) => {
  test.setTimeout(150_000);
  const owner = await account(request, "files");
  const teamId = await paidTeam(request, owner);
  const lib = `${api}/v2/workspaces/${teamId}/b2b`;
  const projectId = (await json(request.post(`${lib}/projects`, { headers: owner.headers, data: { requestKey: randomUUID(), name: "파일 프로젝트", visibility: "private" } }))).project.id as string;
  // Files arrive from the app, not the web: stored through the API.
  const name = "cut-v1.mp4";
  const uploadId = await upload(request, owner, teamId, projectId, name);
  await expect
    .poll(async () => (await json(request.get(`${lib}/projects/${projectId}/uploads/${uploadId}`, { headers: owner.headers }))).upload.state, { timeout: 45_000 })
    .toBe("ready");

  await login(page, owner, `/dashboard/workspaces/${teamId}/projects/${projectId}/files`);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  // The browser receives the bytes, checks them against the stored hash, then saves.
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "원본 다운로드", exact: true }).click();
  const saved = await readFile(await (await downloading).path());
  expect(saved.equals(await readFile(resolve(media, name)))).toBe(true);
  await expect(page.getByText("검증 완료 · 파일 저장 시작됨", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "임시 수령 삭제", exact: true }).click();
  await expect(page.getByRole("region", { name: "원본 수령", exact: true })).toHaveCount(0);

  // Delete moves the file to the trash for 30 days.
  const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /작업$/ }) }).first();
  await row.getByRole("button", { name: /작업$/ }).click();
  await page.getByRole("menuitem", { name: "삭제", exact: true }).click();
  const confirmDelete = page.getByRole("alertdialog", { name: "파일 삭제" });
  await expect(confirmDelete).toContainText("30일");
  await confirmDelete.getByRole("button", { name: "삭제", exact: true }).click();
  const recent = page.getByText(/^최근 삭제한 파일 1$/);
  await expect(recent).toBeVisible();
  await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);

  // 최근 삭제한 파일 names the KST day 30 days after the delete, worked out here by hand.
  const { trashedAt } = (await json(request.get(`${lib}/file-trash`, { headers: owner.headers }))).entries[0] as { trashedAt: string };
  const until = new Date(Date.parse(trashedAt) + 30 * 86_400_000 + 9 * 3_600_000);
  await recent.click();
  const trashed = page.getByRole("list", { name: "최근 삭제한 파일" }).getByRole("listitem");
  await expect(trashed).toHaveCount(1);
  await expect(trashed).toContainText(name);
  await expect(trashed).toContainText(`${until.getUTCMonth() + 1}월 ${until.getUTCDate()}일까지 복원할 수 있습니다`);
  await trashed.getByRole("button", { name: "복원", exact: true }).click();
  await expect(page.getByText(/^최근 삭제한 파일/)).toHaveCount(0);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
});
