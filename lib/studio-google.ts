import { buildCallbackUrl, isBase64Url } from "./device-connect";

export function studioRequest(query: URLSearchParams) {
  const state = query.get("state") ?? "";
  const codeChallenge = query.get("code_challenge") ?? "";
  if (
    query.has("redirect_uri") ||
    query.get("code_challenge_method") !== "S256" ||
    state.length !== 32 || !isBase64Url(state, 32) ||
    codeChallenge.length !== 43 || !isBase64Url(codeChallenge)
  ) return null;
  return { state, codeChallenge };
}

// Unlike the desktop handoff, Studio has exactly one destination and takes no redirect parameter.
export const studioCallback = (state: string, code: string) =>
  buildCallbackUrl(new URL("ai.prepix.studio://auth/google"), { state, code });
