"use client";

import { storeSession } from "@/lib/api/session";
import { useState, useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Field, Notice, inputClass } from "@/components/ui";
import { LoadingScreen } from "@/components/loading-screen";
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { Turnstile } from "@/components/auth/turnstile";
import { authService } from "@/lib/api/services/auth.service";
import { sleep } from "@/lib/utils";
import { usePageTitle } from "@/lib/hooks/use-page-title";
import { useI18n } from "@/lib/i18n/context";
import { readReturnTo } from "@/lib/return-to";
import { landing } from "@/lib/home";
import { CouponWaiting } from "@/components/auth/coupon-waiting";
import { markSignedIn } from "@/lib/account-hint";
import { signupHref } from "@/lib/auth-entry";

// Internal paths, plus absolute URLs on a short list of our own hosts — the
// marketing site's onboarding sends people here and expects them back. See
// `lib/return-to.ts` for why the host is matched exactly rather than by suffix.
const safeReturnTo = () => readReturnTo();
const subscribeHydration = () => () => {};
const clientHydrated = () => true;
const serverHydrated = () => false;

export default function LoginPage() {
  // SSR must not expose a submittable native form before React attaches its
  // handler: a native GET drops the return destination and share journey.
  const hydrated = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated);
  const { t, lang } = useI18n();
  usePageTitle(t("auth.signIn"));
  const router = useRouter();
  const [authDestination, setAuthDestination] = useState<string | undefined>(undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [error, setError] = useState("");
  /*
   * After five wrong passwords on one account the API answers 403
   * CAPTCHA_REQUIRED until an attempt carries a solved challenge (action
   * "login"). The widget appears only then; nobody else sees it.
   */
  const [challenge, setChallenge] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);

  /** `router.push` cannot leave the origin; the destination may be prepix.ai. */
  const go = (destination: string) => {
    if (destination.startsWith("/")) {
      router.push(destination);
    } else {
      window.location.assign(destination);
    }
  };

  useEffect(() => {
    // Resolve browser-only returnTo after hydration, keeping the auth switch link safe.
    setAuthDestination(readReturnTo());
  }, []);

  // Already signed in? Skip the form.
  useEffect(() => {
    if (localStorage.getItem("accessToken") || localStorage.getItem("refreshToken")) {
      void landing(safeReturnTo()).then(go);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hydrated || isLoading || isSigningIn) return;
    setIsLoading(true);
    setError("");

    try {
      const data = await authService.login({
        email,
        password,
        ...(turnstileToken ? { turnstileToken } : {}),
      });

      if (data.accessToken && data.refreshToken) {
        storeSession(data.accessToken, data.refreshToken);
        // So prepix.ai's header can offer "dashboard" instead of "sign in".
        markSignedIn();
      }

      try {
        const userInfo = data.user || (await authService.getMe());
        if (userInfo) {
          localStorage.setItem("userInfo", JSON.stringify(userInfo));
        }
      } catch {
        // non-critical
      }

      setIsLoading(false);
      setIsSigningIn(true);
      await sleep(1000);
      go(await landing(safeReturnTo()));
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      // The server distinguishes "wrong password" from "this account has no
      // password because it signs in with Google". Passing the raw code
      // through would show it to the person; this is the sentence that gets
      // them in, and the reset link they would otherwise reach for declines
      // for this account too.
      const code = axiosErr.response?.data?.message;
      const challenged = code === "CAPTCHA_REQUIRED" || code === "TURNSTILE_FAILED";
      if (challenged) setChallenge(true);
      setError(
        code === "GOOGLE_ACCOUNT_NO_PASSWORD"
          ? t("auth.googleAccountNoPassword")
          : code === "CAPTCHA_REQUIRED"
            ? t("auth.loginChallenge")
            : code === "TURNSTILE_FAILED"
              ? t("auth.verificationFailed")
              : // The API's own sentence is English; ours is in the reader's language.
                code === "Invalid email or password" || !code
                ? t("auth.loginFailed")
                : code,
      );
      // The token left with the request and is spent either way.
      setTurnstileReset((n) => n + 1);
      setIsLoading(false);
    }
  };

  if (isSigningIn) {
    return (
      <LoadingScreen
        title={t("auth.signingYouIn")}
        subtitle={t("auth.pleaseWait")}
      />
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {t("auth.signIn")}
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          {t("auth.noAccountPrompt")}
          <Link href={signupHref({ lang, returnTo: authDestination })} className="text-foreground underline underline-offset-4 hover:no-underline">
            {t("auth.createOne")}
          </Link>
        </p>
      </div>

      <CouponWaiting returnTo={authDestination} />

      {/* Error */}
      {error && <Notice tone="danger">{error}</Notice>}

      {/* Form */}
      <form onSubmit={handleLogin} className="space-y-5">
        <fieldset disabled={!hydrated || isLoading || isSigningIn} className="space-y-5">
        <Field label={t("auth.email")} htmlFor="email">
          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
            placeholder={t("auth.emailPlaceholder")}
            className={inputClass}
          />
        </Field>

        <Field
          label={t("auth.password")}
          htmlFor="password"
          aside={
            <Link href={`/forgot-password?locale=${lang}`} className="text-muted hover:text-foreground">
              {t("auth.forgotPassword")}
            </Link>
          }
        >
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            placeholder={t("auth.passwordPlaceholderDots")}
            className={inputClass}
          />
        </Field>

        {challenge ? (
          <Turnstile
            action="login"
            onToken={setTurnstileToken}
            resetKey={turnstileReset}
          />
        ) : null}

        <Button
          type="submit"
          className="w-full"
          disabled={!hydrated || isLoading || isSigningIn}
          aria-busy={isLoading}
        >
          {isLoading ? t("auth.signingIn") : t("auth.continue")}
        </Button>
        </fieldset>
      </form>

      {/* Google */}
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-border" />
          <span className="text-xs text-muted">{t("auth.or")}</span>
          <div className="h-px flex-1 bg-border" />
        </div>
        <GoogleSignInButton
          text="signin_with"
          onError={(m) => setError(m)}
          onSuccess={async () => {
            setError("");
            setIsSigningIn(true);
            await sleep(800);
            go(await landing(safeReturnTo()));
          }}
        />
      </div>

      {/* Footer */}
      <p className="text-center text-xs leading-relaxed text-muted">
        {t("auth.agreeToTermsPrefix")}
        <Link href="/terms" className="underline underline-offset-2 hover:text-foreground">{t("auth.terms")}</Link>,{" "}
        <Link href="/privacy" className="underline underline-offset-2 hover:text-foreground">{t("auth.privacy")}</Link>{" "}
        &amp;{" "}
        <Link href="/refund-policy" className="underline underline-offset-2 hover:text-foreground">{t("auth.refundPolicy")}</Link>
        {t("auth.agreeToTermsSuffix")}
      </p>
    </div>
  );
}
