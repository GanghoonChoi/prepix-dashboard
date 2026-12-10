import test from "node:test";
import assert from "node:assert/strict";
import { agentUsageLine, type AgentMeter } from "./agent-usage";

const base: AgentMeter = {
  weekPct: 40,
  weekResetsAt: Date.parse("2026-12-13T15:00:00Z"),
  monthPct: 12,
  monthResetsAt: Date.parse("2026-12-31T15:00:00Z"),
  unlimited: false,
};

test("ko line shows the month percent and the weekly reset in Seoul time", () => {
  assert.deepEqual(agentUsageLine(base, "ko"), { value: "12%", foot: "이번 주 40% · 12월 14일 초기화" });
});

test("en line", () => {
  assert.deepEqual(agentUsageLine(base, "en"), { value: "12%", foot: "This week 40% · resets Dec 14" });
});

test("absent or unlimited gives null", () => {
  assert.equal(agentUsageLine(undefined, "ko"), null);
  assert.equal(agentUsageLine({ ...base, unlimited: true }, "ko"), null);
});

test("month-only limit drops the weekly clause and shows the month reset", () => {
  const a = { ...base, weekPct: null };
  assert.deepEqual(agentUsageLine(a, "ko"), { value: "12%", foot: "1월 1일 초기화" });
  assert.deepEqual(agentUsageLine(a, "en"), { value: "12%", foot: "resets Jan 1" });
});

test("week-only limit shows the week percent and the weekly reset alone", () => {
  const a = { ...base, monthPct: null };
  assert.deepEqual(agentUsageLine(a, "ko"), { value: "40%", foot: "12월 14일 초기화" });
  assert.deepEqual(agentUsageLine(a, "en"), { value: "40%", foot: "resets Dec 14" });
});

test("both null gives null", () => {
  assert.equal(agentUsageLine({ ...base, weekPct: null, monthPct: null }, "ko"), null);
});

test("a missing pct field is treated like null, never printed as undefined%", () => {
  const { weekPct: _w, ...noWeek } = base;
  assert.deepEqual(agentUsageLine(noWeek as AgentMeter, "en"), { value: "12%", foot: "resets Jan 1" });
  assert.equal(agentUsageLine({ ...base, weekPct: undefined, monthPct: undefined } as unknown as AgentMeter, "en"), null);
});
