import type { Lang } from "./format";

/** `agent` on GET /usage: epoch ms, integer percents; absent when the server's mode is off. */
export type AgentMeter = {
  weekPct: number | null;
  weekResetsAt: number;
  monthPct: number | null;
  monthResetsAt: number;
  unlimited: boolean;
};

/** The day agent use resets, always in Seoul time: "12월 28일" / "Dec 28". */
export const agentResetDay = (at: number | string, lang: Lang) =>
  new Date(at).toLocaleDateString(lang === "ko" ? "ko-KR" : "en-US", {
    timeZone: "Asia/Seoul",
    month: lang === "ko" ? "long" : "short",
    day: "numeric",
  });

/** Home tile and usage-card line for agent editing. Percent only, never money. */
export function agentUsageLine(
  agent: AgentMeter | undefined,
  lang: Lang,
): { value: string; foot: string } | null {
  if (!agent || agent.unlimited) return null;
  const { weekPct, monthPct } = agent;
  if (weekPct == null && monthPct == null) return null;
  const resets = (ms: number) => (lang === "ko" ? `${agentResetDay(ms, lang)} 초기화` : `resets ${agentResetDay(ms, lang)}`);
  // Only the limits that exist are named: no weekly limit, no "this week".
  if (weekPct == null) return { value: `${monthPct}%`, foot: resets(agent.monthResetsAt) };
  if (monthPct == null) return { value: `${weekPct}%`, foot: resets(agent.weekResetsAt) };
  const week = lang === "ko" ? `이번 주 ${weekPct}%` : `This week ${weekPct}%`;
  return { value: `${monthPct}%`, foot: `${week} · ${resets(agent.weekResetsAt)}` };
}
