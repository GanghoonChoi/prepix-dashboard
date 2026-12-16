"use client";

import { Suspense, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { Notice, buttonClass } from "@/components/ui";
import { authService } from "@/lib/api/services/auth.service";
import { readAttributionId } from "@/lib/device-connect";
import { studioCallback, studioRequest } from "@/lib/studio-google";

export default function StudioGooglePage() {
  return <Suspense><StudioGoogle /></Suspense>;
}

function StudioGoogle() {
  const params = useSearchParams();
  const request = studioRequest(new URLSearchParams(params.toString()));
  const [error, setError] = useState("");
  const [link, setLink] = useState("");
  const [pending, setPending] = useState(false);
  const connecting = useRef(false);

  if (!request || !process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) {
    return <Notice tone="danger">앱에서 구글 로그인을 다시 시작해 주세요.</Notice>;
  }
  const { state, codeChallenge, mobile } = request;

  // Always require an explicit Google account selection for this request.
  async function connect(user: unknown) {
    if (connecting.current) return;
    connecting.current = true;
    setPending(true);
    setError("");
    try {
      const id = (user as { id?: string } | null)?.id;
      if (!id || (await authService.getMe()).id !== id) throw new Error("account_changed");
      const { code } = await authService.authorizeDevice({
        codeChallenge,
        attributionId: readAttributionId(),
      });
      const url = studioCallback(state, code, mobile);
      setLink(url);
      window.location.replace(url);
    } catch {
      setError("계정을 연결하지 못했어요. 구글로 다시 로그인해 주세요.");
      setPending(false);
      connecting.current = false;
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          PREPIX 로그인
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          {link ? "앱이 열리지 않으면 아래 버튼을 눌러 주세요." :
            pending ? "앱에 연결하고 있어요." : "앱에서 사용할 구글 계정을 선택해 주세요."}
        </p>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      {link ? (
        <a href={link} className={buttonClass() + " w-full"}>PREPIX 열기</a>
      ) : !pending && (
        <GoogleSignInButton text="signin_with" onSuccess={connect} onError={setError} />
      )}
    </div>
  );
}
