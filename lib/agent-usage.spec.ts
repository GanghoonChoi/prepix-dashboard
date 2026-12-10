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

test("null percents read as 0", () => {
  assert.equal(agentUsageLine({ ...base, weekPct: null, monthPct: null }, "ko")?.value, "0%");
});
