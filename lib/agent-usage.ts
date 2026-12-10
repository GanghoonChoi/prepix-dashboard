import type { Lang } from "./format";

/** `agent` on GET /usage: epoch ms, integer percents; absent when the server's mode is off. */
export type AgentMeter = {
  weekPct: number | null;
  weekResetsAt: number;
  monthPct: number | null;
  monthResetsAt: number;
  unlimited: boolean;
};

/** Home tile and usage-card line for agent editing. Percent only, never money. */
export function agentUsageLine(
  agent: AgentMeter | undefined,
  lang: Lang,
): { value: string; foot: string } | null {
  if (!agent || agent.unlimited) return null;
  const { weekPct, monthPct } = agent;
  if (weekPct === null && monthPct === null) return null;
  const fmt = (ms: number) =>
    new Date(ms).toLocaleDateString(lang === "ko" ? "ko-KR" : "en-US", {
      timeZone: "Asia/Seoul",
      month: lang === "ko" ? "long" : "short",
      day: "numeric",
    });
  const resets = (ms: number) => (lang === "ko" ? `${fmt(ms)} 초기화` : `resets ${fmt(ms)}`);
  // Only the limits that exist are named: no weekly limit, no "this week".
  if (weekPct === null) return { value: `${monthPct}%`, foot: resets(agent.monthResetsAt) };
  if (monthPct === null) return { value: `${weekPct}%`, foot: resets(agent.weekResetsAt) };
  const week = lang === "ko" ? `이번 주 ${weekPct}%` : `This week ${weekPct}%`;
  return { value: `${monthPct}%`, foot: `${week} · ${resets(agent.weekResetsAt)}` };
}
