"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOverlayState } from "@heroui/react";
import { Mail, PenLine, Plus } from "lucide-react";
import {
  b2bService,
  type ChangeTeamMember,
  type Invitation,
  type TeamPeople,
  type TeamPerson,
} from "@/lib/api/services/b2b.service";
import { useWorkspace } from "@/components/workspaces/workspace-context";
import {
  ConfirmDialog,
  TeamLoading,
  TeamShell,
} from "@/components/workspaces/shared";
import { RowMenu, RowMenuItem } from "@/components/workspaces/row-menu";
import { Dialog } from "@/components/dialog";
import {
  ago,
  Avatar,
  Badge,
  Button,
  EmptyState,
  Notice,
  SearchField,
  Select,
  tableClass,
  tdClass,
  thClass,
  Toolbar,
  SortHeader,
  sortRows,
  useSort,
} from "@/components/ui";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/format";
import { AddSeats } from "./add-seats";
import { OwnershipControls } from "./ownership";
import { changeInvitation, InviteForm, useInvitationStatus } from "./invitations";
import { B2bError, errorCode, useCopy } from "./shared";
import { RolesTip, roleSummary } from "./team-roles";

/**
 * 멤버, the way Figma's people list works (2026-10-08): one table of who is
 * on the team and who is invited. A role is changed where it is shown; the
 * row's menu holds the rest. No tabs, no filters beyond a search, and no
 * reason to type — the audit trail names the action itself.
 *
 * 멤버 = 좌석 = 결제 (2026-10-08): every member but a viewer holds a paid
 * seat, like Figma. There is no seat column; a member short of one says so,
 * and whoever can pay buys the rest of the month right here.
 */
export function TeamMembers() {
  const { data, b2b } = useWorkspace()!;
  const c = useCopy();
  const { lang } = useI18n();
  const status = useInvitationStatus();
  const [roster, setRoster] = useState<TeamPeople | null>(null);
  const [sort, sortBy] = useSort<"name" | "role" | "active">({ key: "role", dir: "asc" });
  const [invites, setInvites] = useState<Invitation[]>([]);
  // Two errors: the list failing to load, and an action failing. A reread
  // after a failed action must not wipe what went wrong.
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [removing, setRemoving] = useState<TeamPerson | null>(null);
  // Making someone an admin asks first, and offers 결제 권한 with it: an admin
  // who cannot see the plan is the half-admin people did not understand.
  const [appointing, setAppointing] = useState<TeamPerson | null>(null);
  const [withBilling, setWithBilling] = useState(true);
  const invite = useOverlayState();
  const appointDialog = useOverlayState();
  // Handing over ownership starts from the row too: pick 소유자 for someone.
  const [handover, setHandover] = useState<TeamPerson | null>(null);
  const handoverDialog = useOverlayState();
  const buy = useOverlayState();
  const sequence = useRef(0);
  const id = data.workspace.id;
  const manager = !!b2b?.enrolled && b2b.allowedActions.manage;
  const load = useCallback(async () => {
    // A refused page sends nothing: no roster read, no 30s poll of 403s.
    if (!manager) return null;
    const request = ++sequence.current;
    try {
      const [people, invitations] = await Promise.all([
        b2bService.members(id),
        b2bService.invitations(id),
      ]);
      if (request !== sequence.current) return null;
      setRoster(people);
      setInvites(invitations.invitations.filter((i) => !i.acceptedAt && !i.revokedAt && !i.projectId));
      setLoadError("");
      return people;
    } catch (e) {
      if (request !== sequence.current) return null;
      setRoster(null);
      setLoadError(errorCode(e));
      return null;
    }
  }, [id, manager]);
  useEffect(() => {
    const requests = sequence;
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 30000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      requests.current++;
    };
  }, [load]);

  if (!b2b?.enrolled || !b2b.allowedActions.manage)
    return <B2bError code="B2B_TEAM_MANAGER_REQUIRED" />;
  // Before the first payment the page lines people up: invitations are held
  // and go out when the team is paid for. No seats exist yet to count or buy.
  const preparing = b2b.team.currentState === "preparing";
  const editable = b2b.team.currentState === "active" || preparing;
  const owner = data.role === "owner";
  const canBill = b2b.allowedActions.billing;
  const people = roster?.people ?? [];
  const seats = roster?.seats;
  // The server buys the shortfall by itself (billing auto-seats).
  const auto = !!roster?.autoSeats;
  const q = query.trim().toLowerCase();
  const match = (text: string) => !q || text.toLowerCase().includes(q);
  const rank = { owner: 0, admin: 1, editor: 2, reviewer: 3 } as const;
  const shown = sortRows(
    sortRows(people.filter((p) => match(`${p.name ?? ""} ${p.email}`)), { key: "name", dir: "asc" }, (p) => p.name || p.email, lang),
    sort,
    (p, key) => (key === "role" ? rank[p.role] : key === "active" ? (p.lastActiveAt ? Date.parse(p.lastActiveAt) : null) : p.name || p.email),
    lang,
  );
  const pending = invites.filter((i) => match(i.email));

  const run = async (work: () => Promise<unknown>) => {
    if (busy) return null;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(errorCode(e));
    } finally {
      setBusy(false);
    }
    return load();
  };
  const change = (p: TeamPerson, action: ChangeTeamMember["action"], reason: string) =>
    b2bService.changeTeamMember(id, p.userId, {
      requestKey: crypto.randomUUID(),
      revision: p.revision,
      action,
      reason,
    });
  const turnOnSeat = (p: TeamPerson) =>
    b2bService.setSeat(id, p.userId, { requestKey: crypto.randomUUID(), editing: true });
  const setRole = async (p: TeamPerson, next: "admin" | "editor" | "reviewer") => {
    const after = await run(async () => {
      await change(p, next, "역할 변경");
      // The seat follows the role: someone who now edits wants one.
      if (next !== "reviewer" && (p.seat ?? "none") === "none") await turnOnSeat(p);
    });
    // Short of a seat now: offer to pay for it at once, unless that is automatic.
    if (next !== "reviewer" && canBill && !after?.autoSeats && after?.seats?.waiting) buy.open();
  };
  const appoint = async (p: TeamPerson, billing: boolean) => {
    let changed = false;
    const after = await run(async () => {
      await change(p, "admin", "관리자 지정");
      changed = true;
      if ((p.seat ?? "none") === "none") await turnOnSeat(p);
    });
    // The role moved the row's revision, so the grant uses the reread row.
    const fresh = after?.people.find((x) => x.userId === p.userId);
    if (changed && billing && fresh && !fresh.billingAllowed)
      await run(() =>
        b2bService.changeAffiliation(id, fresh.userId, {
          requestKey: crypto.randomUUID(),
          revision: fresh.revision,
          kind: fresh.kind,
          billingAllowed: true,
          reason: "결제 권한 주기",
        }),
      );
    appointDialog.close();
    if (canBill && !after?.autoSeats && after?.seats?.waiting) buy.open();
  };
  // The owner cannot be changed here, nor can you change yourself, and only
  // the owner manages admins (the server enforces all three).
  const manageable = (p: TeamPerson) =>
    editable &&
    p.role !== "owner" &&
    p.userId !== data.currentUserId &&
    (owner || p.role !== "admin");

  return (
    // No page title: the roster's toolbar names it, with its count.
    <TeamShell>
      {loadError && <B2bError code={loadError} retry={() => void load()} />}
      {error && <B2bError code={error} />}
      {!roster ? (
        !loadError && <TeamLoading />
      ) : (
        <div className="space-y-4">
          {!preparing && roster.viewers && <p className="text-xs text-muted">{c(`무료 Viewer ${roster.viewers.reserved}/${roster.viewers.capacity}명 · 대기 초대 포함 · 유료 좌석 수까지`, `Free Viewers ${roster.viewers.reserved}/${roster.viewers.capacity} · includes pending invitations · limited to paid seats`)}</p>}
          {!preparing && !!seats?.waiting && (
            <div data-testid="seat-shortage">
              <Notice
                role="status"
                tone="warning"
                action={
                  canBill &&
                  editable &&
                  !auto && (
                    <Button size="sm" onClick={buy.open}>
                      {c(`좌석 ${seats.waiting}개 추가`, `Add ${seats.waiting} seat${seats.waiting > 1 ? "s" : ""}`)}
                    </Button>
                  )
                }
              >
                {auto
                  ? c(
                      `${seats.waiting}명의 좌석을 남은 기간만큼 자동으로 결제하고 있어요. 잠시 뒤 바로 편집할 수 있습니다.`,
                      `Buying ${seats.waiting} seat${seats.waiting > 1 ? "s" : ""} for the rest of this period automatically. They can edit in a moment.`,
                    )
                  : canBill
                  ? c(
                      `${seats.waiting}명이 좌석을 기다리고 있어요. 좌석을 추가하면 바로 편집할 수 있습니다.`,
                      `${seats.waiting} waiting for a seat. Add seats and they can edit right away.`,
                    )
                  : c(
                      `${seats.waiting}명이 좌석을 기다리고 있어요. 결제 권한이 있는 멤버에게 좌석 추가를 요청하세요.`,
                      `${seats.waiting} waiting for a seat. Ask someone with billing permission to add seats.`,
                    )}
              </Notice>
            </div>
          )}
          <section className="space-y-2">
            <Toolbar title={c("멤버", "People")} count={people.length}>
              <SearchField
                value={query}
                onChange={setQuery}
                label={c("멤버 검색", "Search people")}
                placeholder={c("이름·이메일 검색…", "Search people…")}
              />
              {!preparing && seats && (
                <span
                  className="inline-flex h-8 items-center gap-1.5 text-[13px]"
                  title={c("좌석 · 사용/구매 (뷰어는 무료)", "Seats · used/bought (viewers are free)")}
                >
                  <PenLine size={15} strokeWidth={1.75} className="text-muted" aria-hidden="true" />
                  <span className="tabular-nums">
                    {seats.assigned}
                    <span className="text-muted">/{seats.capacity}</span>
                  </span>
                </span>
              )}
              {editable && (
                <Button size="sm" onClick={invite.open}>
                  <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  {c("초대", "Invite")}
                </Button>
              )}
            </Toolbar>
            <div className="overflow-x-auto">
              <table className={`${tableClass} min-w-[32rem] table-fixed`}>
                <thead>
                  <tr>
                    <SortHeader column="name" label={c("이름", "Name")} sort={sort} onSort={sortBy} />
                    <SortHeader column="role" label={c("역할", "Role")} sort={sort} onSort={sortBy} className="w-32" extra={<RolesTip />} />
                    <SortHeader column="active" label={c("최근 활동", "Last active")} sort={sort} onSort={sortBy} className="hidden w-28 md:table-cell" />
                    <th className={`${thClass} relative w-12`}>
                      <span className="sr-only">{c("작업", "Actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.userId} data-person={p.email}>
                      <td className={tdClass}>
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar id={p.userId} name={p.name || p.email} />
                          <div className="min-w-0">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="truncate font-medium">{p.name || p.email}</span>
                              {p.userId === data.currentUserId && <span className="text-muted">{c("(나)", "(You)")}</span>}
                              {p.kind === "external" && <Badge>{c("외부", "Guest")}</Badge>}
                              {p.billingAllowed && p.role !== "owner" && <Badge>{c("결제 권한", "Billing")}</Badge>}
                              {data.pendingTransfer?.toUserId === p.userId && (
                                <Badge tone="warning" dot>
                                  {c("소유자 수락 대기", "Ownership pending")}
                                </Badge>
                              )}
                              {!preparing && p.seat === "waiting" && (
                                <Badge tone="warning" dot>
                                  {c("좌석 대기", "Waiting for seat")}
                                </Badge>
                              )}
                              {p.suspendedAt && <Badge tone="danger">{c("정지됨", "Suspended")}</Badge>}
                              {p.accountUnavailable && <Badge tone="danger">{c("계정 사용 불가", "Account unavailable")}</Badge>}
                            </div>
                            <p className="truncate text-xs text-muted">{p.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className={tdClass}>
                        {manageable(p) && !p.suspendedAt ? (
                          <Select
                            size="sm"
                            aria-label={c(`${p.name || p.email} 역할`, `Role of ${p.name || p.email}`)}
                            value={p.role}
                            disabled={busy}
                            onChange={(e) => {
                              const next = e.target.value as "owner" | "admin" | "editor" | "reviewer";
                              if (next === "owner") {
                                setHandover(p);
                                handoverDialog.open();
                              } else if (next === "admin") {
                                setWithBilling(!!roster?.canDelegateBilling && !p.billingAllowed);
                                setAppointing(p);
                                appointDialog.open();
                              } else void setRole(p, next);
                            }}
                          >
                            {owner && p.kind === "internal" && <option value="owner">{c("소유자", "Owner")}</option>}
                            {owner && p.kind === "internal" && <option value="admin">{c("관리자", "Admin")}</option>}
                            <option value="editor">{c("편집자", "Editor")}</option>
                            <option value="reviewer">{c("뷰어", "Viewer")}</option>
                          </Select>
                        ) : (
                          <span className="text-muted">{c(...roleCopy[p.role])}</span>
                        )}
                      </td>
                      <td className={`${tdClass} hidden whitespace-nowrap text-muted md:table-cell`}>{ago(p.lastActiveAt, lang)}</td>
                      <td className={`${tdClass} text-right`}>
                        <RowMenu label={c(`${p.name || p.email} 작업`, `Actions for ${p.name || p.email}`)}>
                          {owner && roster.canDelegateBilling && p.role !== "owner" && !p.suspendedAt && (
                            <RowMenuItem
                              disabled={busy}
                              onClick={() =>
                                void run(() =>
                                  b2bService.changeAffiliation(id, p.userId, {
                                    requestKey: crypto.randomUUID(),
                                    revision: p.revision,
                                    kind: p.kind,
                                    billingAllowed: !p.billingAllowed,
                                    reason: p.billingAllowed ? "결제 권한 회수" : "결제 권한 주기",
                                  }),
                                )
                              }
                            >
                              {p.billingAllowed ? c("결제 권한 회수", "Remove billing permission") : c("결제 권한 주기", "Give billing permission")}
                            </RowMenuItem>
                          )}
                          {/* Someone whose seat was turned off before seats followed roles. */}
                          {manageable(p) && p.role !== "reviewer" && !p.suspendedAt && (p.seat ?? "none") === "none" && (
                            <RowMenuItem disabled={busy} onClick={() => void run(() => turnOnSeat(p))}>
                              {c("좌석 켜기", "Turn on seat")}
                            </RowMenuItem>
                          )}
                          {manageable(p) && p.suspendedAt && (
                            <RowMenuItem disabled={busy} onClick={() => void run(() => change(p, "reactivate", "다시 활성화"))}>
                              {c("다시 활성화", "Reactivate")}
                            </RowMenuItem>
                          )}
                          {manageable(p) && (
                            <RowMenuItem tone="danger" disabled={busy} onClick={() => setRemoving(p)}>
                              {c("팀에서 제거", "Remove from team")}
                            </RowMenuItem>
                          )}
                        </RowMenu>
                      </td>
                    </tr>
                  ))}
                  {pending.map((row) => (
                    <tr key={row.id} data-invitation={row.email}>
                      <td className={tdClass}>
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-border text-muted">
                            <Mail size={14} strokeWidth={1.75} aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="truncate font-medium">{row.email}</span>
                              <Badge>{c("초대됨", "Invited")}</Badge>
                            </div>
                            <p className="truncate text-xs text-muted">
                              {status(row)}
                              {/* A held invitation's week starts at payment. */}
                              {row.deliveryState !== "held" && <> · {c("만료", "Expires")} {formatDate(row.expiresAt, lang)}</>}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className={`${tdClass} text-muted`}>
                        {c(...roleCopy[row.teamRole])}
                      </td>
                      <td className={`${tdClass} hidden md:table-cell`} />
                      <td className={`${tdClass} text-right`}>
                        {/* An admin's invitation is the owner's to resend or cancel. */}
                        {editable && (owner || row.teamRole !== "admin") && (
                          <RowMenu label={c(`${row.email} 초대 작업`, `Invitation actions for ${row.email}`)}>
                            {row.deliveryState !== "held" && (
                              <RowMenuItem disabled={busy} onClick={() => void run(() => changeInvitation(id, row, "resend"))}>
                                {c("다시 보내기", "Resend")}
                              </RowMenuItem>
                            )}
                            <RowMenuItem tone="danger" disabled={busy} onClick={() => void run(() => changeInvitation(id, row, "revoke"))}>
                              {c("초대 취소", "Cancel invitation")}
                            </RowMenuItem>
                          </RowMenu>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shown.length + pending.length === 0 && (
              <EmptyState frame="none" title={c("검색과 맞는 사람이 없습니다.", "No one matches your search.")} />
            )}
          </section>

        </div>
      )}
      {owner && handover && (
        <Dialog state={handoverDialog} title={c("소유권 이전하기", "Transfer ownership")}>
          <div className="space-y-3">
            <p className="text-[13px] leading-5 text-muted">
              {c(
                `${handover.name || handover.email}님이 수락하면 소유자가 바뀌고, 나는 관리자가 돼요.`,
                `Once ${handover.name || handover.email} accepts, they become the owner and you become an admin.`,
              )}
            </p>
            <OwnershipControls initialTarget={handover.userId} bare onDone={() => void load()} />
          </div>
        </Dialog>
      )}
      {appointing && (
        <Dialog state={appointDialog} title={c("관리자로 지정", "Make admin")}>
          <div className="space-y-4">
          <p className="text-sm font-medium">
            {c(
              `${appointing.name || appointing.email}님을 관리자로 지정할까요?`,
              `Make ${appointing.name || appointing.email} an admin?`,
            )}
          </p>
          <p className="text-[13px] leading-5 text-muted">
            {c(...roleSummary.admin)}
          </p>
          {roster?.canDelegateBilling && !appointing.billingAllowed && (
            <label className="flex items-start gap-2.5 text-[13px] leading-5">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-[var(--foreground)]"
                checked={withBilling}
                onChange={(e) => setWithBilling(e.target.checked)}
              />
              <span>
                <span className="font-medium">{c("플랜과 결제도 맡기기", "Also let them manage plan and billing")}</span>
                <span className="block text-muted">
                  {c(
                    "결제 권한을 함께 줘요. 좌석 추가와 결제 정보, 이용명세서를 다룰 수 있어요.",
                    "Gives billing permission too: adding seats, payment details and statements.",
                  )}
                </span>
              </span>
            </label>
          )}
          <p className="text-xs text-muted">
            {c("관리자도 편집 좌석을 써요(유료).", "Admins hold an editing seat (paid).")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              aria-busy={busy}
              disabled={busy}
              onClick={() =>
                void appoint(appointing, !!roster?.canDelegateBilling && !appointing.billingAllowed && withBilling)
              }
            >
              {c("관리자로 지정", "Make admin")}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={appointDialog.close}>
              {c("취소", "Cancel")}
            </Button>
          </div>
          </div>
        </Dialog>
      )}
      <Dialog state={invite} title={c("멤버 초대", "Invite people")}>
        <InviteForm autoSeats={auto} onSent={async () => void (await load())} />
      </Dialog>
      {canBill && !!seats?.waiting && (
        <AddSeats
          state={buy}
          workspaceId={id}
          userId={data.currentUserId ?? null}
          count={seats.waiting}
          onDone={() => void load()}
        />
      )}
      {removing && (
        <ConfirmDialog
          label={c("팀에서 제거", "Remove from team")}
          onClose={() => {
            if (!busy) setRemoving(null);
          }}
        >
          <p className="text-sm">
            {c(
              `${removing.name || removing.email}님이 팀과 모든 프로젝트에 접근할 수 없게 됩니다. 올린 자료와 코멘트는 남습니다.`,
              `${removing.name || removing.email} loses access to the team and every project. What they uploaded and wrote stays.`,
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              aria-busy={busy}
              disabled={busy}
              onClick={() =>
                void run(() => change(removing, "remove", "팀에서 제거")).then(() => setRemoving(null))
              }
            >
              {c("제거", "Remove")}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setRemoving(null)}>
              {c("취소", "Cancel")}
            </Button>
          </div>
        </ConfirmDialog>
      )}
    </TeamShell>
  );
}

const roleCopy: Record<TeamPerson["role"], [string, string]> = {
  owner: ["소유자", "Owner"],
  admin: ["관리자", "Admin"],
  editor: ["편집자", "Editor"],
  reviewer: ["뷰어", "Viewer"],
};
