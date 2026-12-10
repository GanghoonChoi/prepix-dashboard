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
  const day = new Date(agent.weekResetsAt).toLocaleDateString(lang === "ko" ? "ko-KR" : "en-US", {
    timeZone: "Asia/Seoul",
    month: lang === "ko" ? "long" : "short",
    day: "numeric",
  });
  const week = agent.weekPct ?? 0;
  return {
    value: `${agent.monthPct ?? 0}%`,
    foot: lang === "ko" ? `이번 주 ${week}% · ${day} 초기화` : `This week ${week}% · resets ${day}`,
  };
}
