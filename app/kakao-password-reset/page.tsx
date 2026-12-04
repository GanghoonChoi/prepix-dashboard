"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { PrepixSymbol, Wordmark } from "@/components/brand";
import styles from "./recovery.module.css";
import { Turnstile } from "@/components/auth/turnstile";
import { authService } from "@/lib/api/services/auth.service";
import { usePageTitle } from "@/lib/hooks/use-page-title";

// 01.20/04.08: the reset mail often opens in another browser, so chat keeps the return target under this key.
// Without one, `resume=1` falls back to the cookie chat set in the browser that asked.
const RESUME = /^[\w-]{20,80}$/;

function Recovery() {
  const params = useSearchParams();
  const token = params.get("token");
  const given = params.get("resume");
  const resume = given && RESUME.test(given) ? given : undefined;
  const login = `https://chat.prepix.ai/login/email?resume=${resume ?? "1"}`;
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const title = token ? (done ? "비밀번호를 바꿨어요" : "새 비밀번호 설정") :
    (done ? "메일을 확인해 주세요" : "비밀번호 재설정");
  const description = token ? (done ? "새 비밀번호로 로그인하면 원래 카톡 대화에서 이어갈 수 있어요." : "새 비밀번호를 입력해 주세요.") :
    (done ? "비밀번호를 바꿀 수 있는 링크를 보냈어요. 메일을 받지 못했다면 스팸함을 확인하거나 다시 요청해 주세요." : "가입한 이메일을 입력해 주세요.");
  usePageTitle(title);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const values = new FormData(event.currentTarget);
    setError("");
    if (token && values.get("password") !== values.get("confirm")) {
      setError("비밀번호가 일치하지 않아요.");
      return;
    }
    setLoading(true);
    try {
      if (token) await authService.resetPassword(token, String(values.get("password")));
      else await authService.requestPasswordReset(email, challenge ?? undefined, "kakao-chat", resume);
      setDone(true);
    } catch {
      setError(token ? "비밀번호를 바꾸지 못했어요. 링크가 만료됐다면 다시 요청해 주세요." :
        "재설정 링크를 요청하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      setLoading(false);
      setChallenge(null);
      setReset(value => value + 1);
    }
  }

  return <main className={styles.surface}>
    <section className={styles.screen}>
      <div className={styles.brand} aria-label="PREPIX" role="img"><PrepixSymbol /><Wordmark /></div>
      <h1>{title}</h1>
      <p>{description}</p>
      {done ? <>
        <a href={login}>{token ? "로그인하기" : "로그인으로 돌아가기"}</a>
        {!token && <button type="button" onClick={() => setDone(false)}>메일 다시 받기</button>}
      </> : <form onSubmit={submit}>
        {token ? <>
          <label>새 비밀번호<input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={100} placeholder="새 비밀번호를 입력해 주세요" required /></label>
          <label>새 비밀번호 확인<input name="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={100} placeholder="새 비밀번호를 한 번 더 입력해 주세요" required /></label>
        </> : <>
          <label>이메일<input name="email" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="가입한 이메일을 입력해 주세요" required /></label>
          <Turnstile action="password-reset" onToken={setChallenge} resetKey={reset} />
        </>}
        <button type="submit" disabled={loading} aria-busy={loading}>{token ? "비밀번호 바꾸기" : "재설정 링크 받기"}</button>
        <p role="status" aria-live="polite" className={styles.message}>{error} {error && token && <a href={`/kakao-password-reset?locale=ko${resume ? `&resume=${resume}` : ""}`}>재설정 링크 받기</a>}</p>
      </form>}
      {!token && !done && <a href={login}>로그인으로 돌아가기</a>}
    </section>
  </main>;
}

export default function KakaoPasswordResetPage() {
  return <Suspense fallback={null}><Recovery /></Suspense>;
}
