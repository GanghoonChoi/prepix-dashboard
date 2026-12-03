"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Field, Notice, inputClass } from "@/components/ui";
import { Turnstile } from "@/components/auth/turnstile";
import { authService } from "@/lib/api/services/auth.service";
import { usePageTitle } from "@/lib/hooks/use-page-title";

const login = "https://chat.prepix.ai/login/email?resume=1";

function Recovery() {
  const token = useSearchParams().get("token");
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
      else await authService.requestPasswordReset(email, challenge ?? undefined, "kakao-chat");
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

  return <div className="space-y-8">
    <header><h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
      <p className="mt-1.5 text-sm text-muted">{description}</p></header>
    {done ? <div className="space-y-4">
      <Button className="w-full" onClick={() => location.assign(login)}>{token ? "로그인하기" : "로그인으로 돌아가기"}</Button>
      {!token && <Button className="w-full" onClick={() => setDone(false)}>메일 다시 받기</Button>}
    </div> : <form className="space-y-5" onSubmit={submit}>
      {token ? <>
        <Field htmlFor="password" label="새 비밀번호"><input className={inputClass} id="password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={100} placeholder="새 비밀번호를 입력해 주세요" required /></Field>
        <Field htmlFor="confirm" label="새 비밀번호 확인"><input className={inputClass} id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={100} placeholder="새 비밀번호를 한 번 더 입력해 주세요" required /></Field>
      </> : <>
        <Field htmlFor="email" label="이메일"><input className={inputClass} id="email" name="email" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="가입한 이메일을 입력해 주세요" required /></Field>
        <Turnstile action="password-reset" onToken={setChallenge} resetKey={reset} />
      </>}
      {error && <Notice tone="danger">{error} {token && <a href="/kakao-password-reset?locale=ko">재설정 링크 받기</a>}</Notice>}
      <Button className="w-full" type="submit" disabled={loading} aria-busy={loading}>{token ? "비밀번호 바꾸기" : "재설정 링크 받기"}</Button>
    </form>}
  </div>;
}

export default function KakaoPasswordResetPage() {
  return <Suspense fallback={null}><Recovery /></Suspense>;
}
