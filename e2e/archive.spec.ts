import { readFileSync } from "node:fs";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { account, login, team, videoReady } from "./helpers";

/** A fresh account's new team, open on its 콘텐츠 아카이브. */
async function openArchive(page: Page, request: APIRequestContext, label: string) {
  const user = await account(request, label);
  await login(page, user, `/dashboard/workspaces/${await team(request, user)}/media`);
  await expect(page.getByRole("heading", { name: "콘텐츠 아카이브", level: 1 })).toBeVisible();
}

// There is no proxy pipeline: the player streams the original, so a file the
// browser can decode plays and one it cannot offers the download instead.
test("three files go up at once: the empty one is refused, the mp4 plays, the undecodable one offers its download", async ({ page, request }) => {
  test.setTimeout(120_000);
  await openArchive(page, request, "archive");
  await page.locator('input[type="file"]').setInputFiles([
    { name: "playable.mp4", mimeType: "video/mp4", buffer: readFileSync("e2e/fixtures/playable.mp4") },
    { name: "sidecar.xml", mimeType: "text/xml", buffer: Buffer.alloc(0) },
    { name: "undecodable.mov", mimeType: "video/quicktime", buffer: Buffer.alloc(4096, 3) },
  ]);
  const panel = page.getByRole("region", { name: "전송 패널" });
  await expect(panel.getByRole("listitem")).toHaveCount(3);
  // The empty file is marked in place; the files after it still go.
  await expect(panel.getByRole("listitem").filter({ hasText: "sidecar.xml" })).toContainText("업로드할 수 없음");
  for (const name of ["playable.mp4", "undecodable.mov"])
    await expect(panel.getByRole("listitem").filter({ hasText: name })).toContainText("전송 완료", { timeout: 30_000 });

  // Once verified, a playable file's name in the table is its play button.
  const rows = page.getByRole("row");
  const playableRow = rows.filter({ hasText: "playable.mp4" });
  await expect(playableRow.getByRole("button", { name: "playable.mp4", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(rows.filter({ hasText: "undecodable.mov" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "sidecar.xml" })).toHaveCount(0);

  // Sorted by name, 다음 파일 goes from the mp4 to the undecodable file.
  await page.getByRole("button", { name: "이름" }).click();
  await expect(rows.filter({ hasText: ".m" }).first()).toContainText("playable.mp4");
  await playableRow.getByRole("button", { name: "playable.mp4" }).click();
  const player = page.getByRole("dialog");
  await videoReady(page);
  await player.getByRole("button", { name: "다음 파일" }).click();
  await expect(player).toContainText("재생할 수 없습니다", { timeout: 20_000 });
  await expect(player.getByRole("button", { name: "원본 다운로드" })).toBeVisible();
  await player.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("cancelling a failed upload asks first: backing out keeps it, confirming cancels it", async ({ page, request }) => {
  await openArchive(page, request, "cancel");
  // The failed upload is the starting point, not the check: every part is refused.
  await page.route("**/uploads/*/part", (route) => route.abort());
  await page.locator('input[type="file"]').setInputFiles([{ name: "clip.mov", mimeType: "video/quicktime", buffer: Buffer.alloc(4096, 3) }]);
  const row = page.getByRole("region", { name: "전송 패널" }).getByRole("listitem").filter({ hasText: "clip.mov" });
  await expect(row).toContainText("실패", { timeout: 30_000 });
  await row.getByRole("button", { name: "취소", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "작업 확인" });
  await expect(dialog).toContainText("이 업로드를 취소할까요?");
  await expect(dialog).toContainText("용량 예약을 해제합니다");
  await dialog.getByRole("button", { name: "돌아가기", exact: true }).click();
  await expect(row).toContainText("실패");
  await row.getByRole("button", { name: "취소", exact: true }).click();
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
  await expect(row).toContainText("취소됨");
});
