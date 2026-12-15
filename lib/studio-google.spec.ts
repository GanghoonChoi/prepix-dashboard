import { test } from "node:test";
import assert from "node:assert/strict";
import { studioCallback, studioRequest } from "./studio-google";

const state = "a".repeat(32);
const codeChallenge = "z".repeat(43);
const valid = { state, code_challenge: codeChallenge, code_challenge_method: "S256" };

test("Studio accepts the app's S256 request and returns only a code and state to its fixed link", () => {
  assert.deepEqual(studioRequest(new URLSearchParams(valid)), { state, codeChallenge });
  assert.equal(studioCallback(state, "x+y"), "ai.prepix.studio://auth/google?code=x%2By&state=" + state);
});

test("Studio refuses a caller's destination, invalid state or challenge and plain PKCE", () => {
  const invalid: Record<string, string>[] = [
    { redirect_uri: "https://example.org" },
    { state: "" },
    { code_challenge: "?" + codeChallenge.slice(1) },
    { code_challenge_method: "plain" },
  ];
  for (const patch of invalid) assert.equal(studioRequest(new URLSearchParams({ ...valid, ...patch })), null);
});
