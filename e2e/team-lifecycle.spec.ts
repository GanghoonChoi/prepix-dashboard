import { test, expect } from "@playwright/test";
import { formatDate, formatTime } from "../lib/format";
import { account, api, fixture, json, open, team, type Account } from "./helpers";

const DAY = 86400;
const lifecycle = (input: object) => fixture("b2b-team-lifecycle-fixture.cjs", input);

test("the status and projects pages say what each lifecycle state allows, to the owner and to a member without billing rights", async ({ browser, request }) => {
  test.setTimeout(120_000);
  // Team creation is limited to three per account, so two owners.
  const owner = await account(request, "lifecycle-owner");
  const second = await account(request, "lifecycle-owner2");
  const member = await account(request, "lifecycle-member");
  const ended = async (by: Account, endsInSeconds: number) => {
    const id = await team(request, by);
    lifecycle({ workspaceId: id, action: "period", endsInSeconds });
    return id;
  };
  const teams = {
    "read-only": await ended(owner, -1 * DAY),
    recovery: await ended(owner, -31 * DAY),
    "payment check": await ended(owner, -61 * DAY),
    deleting: await ended(second, -61 * DAY),
    deleted: await ended(second, -62 * DAY),
    "settings missing": await ended(second, -61 * DAY),
  };
  lifecycle({ workspaceId: teams["payment check"], action: "ops_check" });
  lifecycle({ workspaceId: teams["settings missing"], action: "settings_missing" });
  lifecycle({ workspaceId: teams["payment check"], action: "join", userId: member.id });
  lifecycle({ workspaceId: teams.deleting, action: "deleting" });
  lifecycle({ workspaceId: teams.deleted, action: "deleted" });
  lifecycle({ workspaceId: teams.recovery, action: "join", userId: member.id });

  // Boundaries print through lib/format: date and minute in the browser's
  // zone, which is this test's zone too.
  const at = (iso: string) => `${formatDate(iso, "ko")} ${formatTime(iso, "ko")}`;
  const boundaries = async (id: string) =>
    (await json(request.get(`${api}/v2/workspaces/${id}/b2b/lifecycle`, { headers: owner.headers }))).boundaries;
  const readOnly = await boundaries(teams["read-only"]);
  const recovery = await boundaries(teams.recovery);

  const as = {
    owner: await open(browser, owner, "/dashboard/workspaces"),
    member: await open(browser, member, "/dashboard/workspaces"),
    second: await open(browser, second, "/dashboard/workspaces"),
  };
  const rows: {
    state: keyof typeof teams;
    who: keyof typeof as;
    page: "status" | "projects";
    /** test id → the texts it shows */
    shows?: Record<string, string[]>;
    /** test ids that are not on the page */
    hides?: string[];
    /** never said in the status panel */
    lacks?: RegExp;
    /** whether the "이용 복구" link is offered */
    restore?: boolean;
  }[] = [
    {
      state: "read-only", who: "owner", page: "status",
      shows: { "team-lifecycle": ["이용 종료 시각 (E)", at(readOnly.readOnlyFrom), at(readOnly.recoveryFrom), at(readOnly.deletionFrom), "편집·업로드·새 AI·코멘트", "삭제가 시작되지 않았습니다."] },
    },
    // Reading is still allowed, so the projects page carries no notice.
    { state: "read-only", who: "owner", page: "projects", hides: ["team-access-notice"] },
    { state: "recovery", who: "owner", page: "status", shows: { "recovery-detail": ["진행 중인 복구 결제가 없습니다."] }, restore: true },
    // The exact next boundary, and no project or file names.
    { state: "recovery", who: "owner", page: "projects", shows: { "team-access-notice": ["복구 보관 중이라 자료를 열 수 없습니다", at(recovery.deletionFrom)] } },
    { state: "recovery", who: "member", page: "status", shows: { "team-lifecycle": [] }, hides: ["recovery-detail"], lacks: /이용 복구 구매/, restore: false },
    // Only a generic "checks before deletion": no payment word, no billing block.
    {
      state: "payment check", who: "member", page: "status",
      shows: { "deletion-state": ["삭제 시작 전 확인 중입니다. 시작 시각은 아직 확정되지 않았습니다."] },
      hides: ["recovery-detail"], lacks: /결제 확인|운영 보류|payment/i,
    },
    { state: "payment check", who: "owner", page: "projects", shows: { "team-access-notice": ["삭제 예정 시각이 지나 자료를 열 수 없습니다"] } },
    {
      state: "payment check", who: "owner", page: "status",
      shows: { "deletion-state": ["결제 확인이 필요해 삭제를 멈췄습니다"], "recovery-detail": ["확인 기한"] }, restore: false,
    },
    // Even the billing owner gets no firm start time.
    {
      state: "settings missing", who: "second", page: "status",
      shows: { "deletion-state": ["시작 시각은 아직 확정되지 않았습니다"], "team-lifecycle": ["시작 시각 미확정"] },
    },
    { state: "deleting", who: "second", page: "status", shows: { "deletion-state": ["복구할 수 없습니다"] }, restore: false },
    {
      state: "deleted", who: "second", page: "status",
      shows: { "deletion-state": ["삭제가 완료되었습니다"], "team-lifecycle": ["백업 사본 제거 기한"] }, hides: ["recovery-detail"],
    },
    { state: "deleted", who: "second", page: "projects", shows: { "team-access-notice": ["팀 자료가 삭제되어 열 수 없습니다"] } },
  ];

  for (const row of rows)
    await test.step(`${row.who}: ${row.page} of a ${row.state} team`, async () => {
      const { page } = as[row.who];
      await page.goto(`/dashboard/workspaces/${teams[row.state]}/${row.page}`);
      for (const [id, texts] of Object.entries(row.shows ?? {})) {
        await expect(page.getByTestId(id)).toBeVisible();
        for (const text of texts) await expect(page.getByTestId(id)).toContainText(text);
      }
      if (row.lacks) await expect(page.getByTestId("team-lifecycle")).not.toContainText(row.lacks);
      for (const id of row.hides ?? []) await expect(page.getByTestId(id)).toHaveCount(0);
      const restore = page.getByRole("link", { name: "이용 복구", exact: true });
      if (row.restore === true) await expect(restore).toBeVisible();
      if (row.restore === false) await expect(restore).toHaveCount(0);
    });
  for (const session of Object.values(as)) await session.close();
});
