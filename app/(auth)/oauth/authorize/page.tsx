"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Notice } from "@/components/ui";
import { LoadingScreen } from "@/components/loading-screen";
import { authService } from "@/lib/api/services/auth.service";
import { loginHref } from "@/lib/auth-entry";
import { usePageTitle } from "@/lib/hooks/use-page-title";
import { useT } from "@/lib/i18n/context";

/**
 * "Allow Claude to use Prepix": the consent step of the remote MCP's OAuth (backend
 * `remote-mcp/`, docs/remote-mcp.md). An MCP client such as claude.ai sends the person here; once
 * they are signed in and say yes, the backend makes a one-time code bound to the client's PKCE
 * challenge and we go back to the address the client registered. The backend checks the client and
 * its redirect; this page only shows who is asking and passes the answer on.
 */

type Phase = "checking" | "confirm" | "working" | "invalid" | "error";

const PARAMS = ["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

function readRequest(search: string): Record<string, string> | null {
  const q = new URLSearchParams(search);
  if (q.get("response_type") !== "code") return null;
  const out: Record<string, string> = {};
  for (const key of PARAMS) {
    const value = q.get(key);
    if (value) out[key] = value;
  }
  return out.client_id && out.redirect_uri && out.code_challenge ? out : null;
}

export default function OAuthAuthorizePage() {
  const t = useT();
  const [phase, setPhase] = useState<Phase>("checking");
  const [request, setRequest] = useState<Record<string, string> | null>(null);
  const [client, setClient] = useState<{ name: string; redirectHost: string } | null>(null);
  const [account, setAccount] = useState("");
  const busy = useRef(false);
  const app = client?.name ?? "";
  usePageTitle(t("oauth.title", { app: app || "Claude" }));

  useEffect(() => {
    // The request is in the address, readable only after mount (the page prerenders without window).
    const parsed = readRequest(window.location.search);
    if (!parsed) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPhase("invalid");
      return;
    }
    setRequest(parsed);
    const signedIn = localStorage.getItem("accessToken") || localStorage.getItem("refreshToken");
    if (!signedIn) {
      window.location.replace(loginHref({ returnTo: window.location.pathname + window.location.search }));
      return;
    }
    let cancelled = false;
    Promise.all([authService.getMe(), authService.oauthClient(parsed.client_id, parsed.redirect_uri)])
      .then(([me, info]: [{ email?: string }, { name: string; redirectHost: string }]) => {
        if (cancelled) return;
        setAccount(me.email ?? "");
        setClient(info);
        setPhase("confirm");
      })
      .catch(() => {
        if (!cancelled) setPhase("invalid");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const answer = useCallback(
    async (allow: boolean) => {
      if (!request || busy.current) return;
      busy.current = true;
      setPhase("working");
      try {
        const { redirectTo } = await authService.oauthAuthorize({ ...request, allow });
        window.location.replace(redirectTo);
      } catch {
        setPhase("error");
        busy.current = false;
      }
    },
    [request],
  );

  if (phase === "checking") return <LoadingScreen title={t("oauth.title", { app: "Claude" })} subtitle={t("auth.pleaseWait")} />;

  if (phase === "invalid") {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("oauth.invalidTitle")}</h1>
        <p className="text-sm text-muted">{t("oauth.invalidBody")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("oauth.title", { app })}</h1>
        <p className="mt-1.5 text-sm text-muted">{t("oauth.subtitle", { app })}</p>
      </div>

      {phase === "error" && <Notice tone="danger">{t("oauth.failed", { app })}</Notice>}

      <div className="rounded-lg border border-border px-4 py-3">
        <div className="text-xs text-muted">{t("oauth.accountLabel")}</div>
        <div className="mt-1 truncate text-sm text-foreground">{account || "—"}</div>
      </div>

      <div className="space-y-3">
        <Button className="w-full" disabled={phase === "working"} aria-busy={phase === "working"} onClick={() => answer(true)}>
          {phase === "working" ? t("oauth.working") : t("oauth.allow")}
        </Button>
        <Button variant="secondary" className="w-full" disabled={phase === "working"} onClick={() => answer(false)}>
          {t("oauth.deny")}
        </Button>
        <p className="text-xs text-muted">{t("oauth.note", { host: client?.redirectHost ?? "" })}</p>
      </div>
    </div>
  );
}
