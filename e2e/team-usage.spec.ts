import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { account, api, harnessEnv, join, json, open, paidTeam } from "./helpers";

// 사용량: the team's AI time is one pool (per-seat time × seats) and everyone's
// use comes out of it; owners and admins see who used how much.
test("owner sees the team's AI pool and who used it and caps an editor; an editor cannot open 사용량", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const [owner, editor] = await Promise.all(["tu-owner", "tu-editor"].map((l) => account(request, l)));
  const team = await paidTeam(request, owner);
  join(team, editor);
  const period = (await json(request.get(`${api}/v2/workspaces/${team}/b2b/team-usage`, { headers: owner.headers }))).period.id as string;
  // The AI routes are not in this harness, so each person's row of the pool is written directly.
  const psql = (q: string) => execFileSync(process.env.PSQL ?? "psql", [harnessEnv("WORKSPACES_TEST_DATABASE_URL"), "-tAc", q]);
  for (const [who, used] of [[owner, 2700], [editor, 1260]] as const)
    psql(`insert into b2b_team_ai_usage (workspace_id, period_id, user_id, period_start, period_end, limit_seconds, inference_seconds_used)
          values ('${team}', '${period}', '${who.id}', now(), now() + interval '30 days', 9000, ${used})`);

  // The test product: 3 seats × 3,000 s.
  const O = await open(browser, owner, `/dashboard/workspaces/${team}/usage`);
  const stats = O.page.getByRole("region", { name: "팀 AI 시간", exact: true });
  await expect(stats).toContainText("남은 시간84분");
  await expect(stats).toContainText("사용한 시간66분");
  await expect(stats).toContainText("팀 전체150분");
  await expect(stats).toContainText("좌석 3개 × 50분");
  const rows = O.page.getByRole("region", { name: "멤버별 사용량", exact: true }).getByRole("row");
  await expect(rows.filter({ hasText: "tu-owner" })).toContainText("45분");
  await expect(rows.filter({ hasText: "tu-editor" })).toContainText("21분");
  // The owner caps the editor inside the pool.
  await O.page.getByRole("button", { name: /tu-editor.*의 한도/ }).click();
  const dialog = O.page.getByRole("dialog");
  await dialog.getByLabel("이번 기간 한도 (분)").fill("30");
  await dialog.getByRole("button", { name: "저장", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(rows.filter({ hasText: "tu-editor" })).toContainText("30분");

  // An editor has no 사용량 entry, and the address says no.
  const E = await open(browser, editor, `/dashboard/workspaces/${team}`);
  await E.page.waitForURL((u) => u.pathname === `/dashboard/workspaces/${team}`);
  await expect(E.page.getByRole("navigation", { name: "워크스페이스 메뉴" }).getByRole("link", { name: "사용량", exact: true })).toHaveCount(0);
  await E.page.goto(`/dashboard/workspaces/${team}/usage`);
  await expect(E.page.getByTestId("access-denied")).toContainText("권한이 없습니다");
  await Promise.all([O, E].map((v) => v.close()));
});
