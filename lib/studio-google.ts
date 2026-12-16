import { buildCallbackUrl, isBase64Url } from "./device-connect";

export function studioRequest(query: URLSearchParams) {
  const state = query.get("state") ?? "";
  const codeChallenge = query.get("code_challenge") ?? "";
  if (
    query.has("redirect_uri") ||
    (query.has("app") && (query.get("app") !== "mobile" || query.getAll("app").length !== 1)) ||
    query.get("code_challenge_method") !== "S256" ||
    state.length !== 32 || !isBase64Url(state, 32) ||
    codeChallenge.length !== 43 || !isBase64Url(codeChallenge)
  ) return null;
  return { state, codeChallenge, mobile: query.get("app") === "mobile" };
}

// Choose between two fixed app identities. Never accept a caller-provided URL.
export const studioCallback = (state: string, code: string, mobile: boolean) =>
  buildCallbackUrl(new URL(mobile ? "ai.prepix.mobile://auth/google" : "ai.prepix.studio://auth/google"), { state, code });
