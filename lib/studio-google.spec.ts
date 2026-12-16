import { test } from "node:test";
import assert from "node:assert/strict";
import { studioCallback, studioRequest } from "./studio-google";

const state = "a".repeat(32);
const codeChallenge = "z".repeat(43);
const valid = { state, code_challenge: codeChallenge, code_challenge_method: "S256" };

test("Studio accepts the app's S256 request and returns only a code and state to its fixed link", () => {
  assert.deepEqual(studioRequest(new URLSearchParams(valid)), { state, codeChallenge, mobile: false });
  assert.equal(studioCallback(state, "x+y", false), "ai.prepix.studio://auth/google?code=x%2By&state=" + state);
});

test("only PREPIX iOS receives the mobile callback", () => {
  const params = new URLSearchParams({ ...valid, app: "mobile" });
  const request = studioRequest(params);
  assert.ok(request?.mobile);
  assert.equal(studioCallback(state, "x+y", request.mobile), "ai.prepix.mobile://auth/google?code=x%2By&state=" + state);
  params.append("app", "mobile");
  assert.equal(studioRequest(params), null);
});

test("Studio refuses a caller's destination, invalid state or challenge and plain PKCE", () => {
  const invalid: Record<string, string>[] = [
    { redirect_uri: "https://example.org" },
    { app: "other://auth" },
    { state: "" },
    { code_challenge: "?" + codeChallenge.slice(1) },
    { code_challenge_method: "plain" },
  ];
  for (const patch of invalid) assert.equal(studioRequest(new URLSearchParams({ ...valid, ...patch })), null);
});
