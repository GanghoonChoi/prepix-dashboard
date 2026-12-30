"use client";

import { useEffect, useRef, useState } from "react";
import { useOverlayState } from "@heroui/react";
import { Dialog } from "@/components/dialog";
import { useToast } from "@/components/toast";
import { Badge, Button } from "@/components/ui";
import { Block } from "@/components/workspaces/shared";
import { creditsService, type CreditPack, type Credits } from "@/lib/api/services/credits.service";
import { formatDate, formatMoney } from "@/lib/format";
import { useI18n } from "@/lib/i18n/context";

const messageOf = (e: unknown) => String((e as { response?: { data?: { message?: unknown } } })?.response?.data?.message ?? "");

/**
 * 크레딧: what is left, and the four top-ups, charged to the subscription's card (policy 2026-12-23).
 * Absent until the server puts them on sale, unless the account already has some.
 */
export function CreditsCard() {
  const { lang } = useI18n();
  const c = (ko: string, en: string) => (lang === "ko" ? ko : en);
  const toast = useToast();
  const [credits, setCredits] = useState<Credits | null>(null);
  const [pack, setPack] = useState<CreditPack | null>(null);
  const [refundId, setRefundId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const buying = useOverlayState();
  const refunding = useOverlayState();
  // One purchase, one key: kept while its answer is unknown, so a second press asks about the same charge.
  const requestKey = useRef("");

  useEffect(() => {
    let live = true;
    // An addition to the page: when it cannot be read, the plan still can.
    creditsService.overview().then((r) => live && setCredits(r)).catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!credits || (!credits.onSale && credits.lots.length === 0)) return null;
  const n = (value: number) => value.toLocaleString(lang === "ko" ? "ko-KR" : "en-US");
  const refundLot = credits.lots.find((l) => l.id === refundId);

  const open = (p: CreditPack) => {
    requestKey.current = crypto.randomUUID();
    setPack(p);
    buying.open();
  };
  const buy = async () => {
    if (!pack || busy) return;
    setBusy(true);
    try {
      setCredits(await creditsService.buy({ requestKey: requestKey.current, pack: pack.id, amount: pack.amount }));
      buying.close();
      toast(c(`${n(pack.credits)}크레딧을 충전했어요.`, `${n(pack.credits)} credits added.`), "success");
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (!status || messageOf(e) === "CREDIT_PURCHASE_PENDING") {
        // The window stays open on the same key.
        toast(c("결제 결과를 확인하고 있어요. 잠시 후 다시 눌러 주세요. 두 번 결제되지 않아요.", "We're checking the payment. Press again in a moment; you won't be charged twice."), "error");
      } else {
        buying.close();
        toast(
          status === 402
            ? c("카드가 승인되지 않아 결제되지 않았어요.", "The card was declined. You weren't charged.")
            : c("결제하지 못했어요. 새로고침한 뒤 다시 시도해 주세요.", "The payment didn't go through. Refresh and try again."), "error");
      }
    } finally {
      setBusy(false);
    }
  };
  const refund = async () => {
    if (!refundLot || busy) return;
    setBusy(true);
    try {
      setCredits(await creditsService.refund(refundLot.id));
      toast(c("환불했어요. 카드사 반영까지 며칠 걸릴 수 있어요.", "Refunded. Your card company may take a few days to show it."), "success");
    } catch (e) {
      toast(
        messageOf(e) === "CREDIT_REFUND_PENDING"
          ? c("환불을 확인하고 있어요. 반영되지 않으면 support@prepix.ai로 알려 주세요.", "We're confirming the refund. If it doesn't show up, write to support@prepix.ai.")
          : c("환불하지 못했어요. 이미 사용했거나 7일이 지난 충전분은 환불되지 않아요.", "Couldn't refund. Credits that were used, or bought over 7 days ago, can't be refunded."), "error");
    } finally {
      refunding.close();
      setBusy(false);
    }
  };

  return (
    <Block title={c("크레딧", "Credits")}>
      <p className="text-[13px] text-muted">
        <span className="mr-1.5 text-2xl font-semibold tracking-tight text-foreground tabular-nums">{n(credits.available)}</span>
        {c("프로젝트의 기본 횟수를 다 쓴 뒤 Agent 편집 1회에 20, 숏폼 1개에 200을 써요.", "After a project's own allowance: 20 for an Agent edit, 200 for a short.")}
      </p>
      {credits.onSale && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {credits.packs.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={!credits.canBuy}
              onClick={() => open(p)}
              className="rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-foreground/40 disabled:pointer-events-none disabled:opacity-50"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-base font-semibold tabular-nums">{c(`${n(p.credits)}크레딧`, `${n(p.credits)} credits`)}</span>
                {p.bonusPercent > 0 && <Badge tone="success">+{p.bonusPercent}%</Badge>}
              </span>
              <span className="mt-1 block text-[13px] text-muted">
                ${p.usd} · {c(`${formatMoney(p.amount, lang)} 결제`, `Charged as ${formatMoney(p.amount, lang)}`)}
              </span>
            </button>
          ))}
        </div>
      )}
      {credits.onSale && !credits.canBuy && (
        <p className="mt-3 text-xs text-muted">{c("카드로 구독 중일 때 충전할 수 있어요.", "Top-ups need an active subscription paid by card.")}</p>
      )}
      {credits.lots.length > 0 && (
        <ul className="mt-4 divide-y divide-border border-t border-border text-[13px]">
          {credits.lots.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
              <span className="tabular-nums">
                {c(`${n(l.remaining)} / ${n(l.credits)} 남음`, `${n(l.remaining)} of ${n(l.credits)} left`)}
                <span className="ml-2 text-muted">{c(`${formatDate(l.expiresAt, lang)}까지`, `until ${formatDate(l.expiresAt, lang)}`)}</span>
              </span>
              {l.refundable && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setRefundId(l.id); refunding.open(); }}>
                  {c("환불", "Refund")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog state={buying} title={pack ? c(`${n(pack.credits)}크레딧 충전`, `Add ${n(pack.credits)} credits`) : ""}>
        {pack && (
          <p className="text-sm text-muted">
            {c(
              `구독에 등록한 카드로 ${formatMoney(pack.amount, lang)}(부가세 포함)을 결제해요. 1년 동안 쓸 수 있고, 7일 안에 하나도 쓰지 않았다면 전액 환불돼요.`,
              `We'll charge ${formatMoney(pack.amount, lang)}, VAT included, to your subscription's card. Credits last a year, and are refunded in full within 7 days if none were used.`,
            )}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => buying.close()}>{c("취소", "Cancel")}</Button>
          <Button size="sm" disabled={busy} onClick={() => void buy()}>
            {busy ? c("결제하는 중…", "Paying…") : pack && c(`${formatMoney(pack.amount, lang)} 결제`, `Pay ${formatMoney(pack.amount, lang)}`)}
          </Button>
        </div>
      </Dialog>
      <Dialog state={refunding} title={c("크레딧을 환불할까요?", "Refund these credits?")}>
        {refundLot && (
          <p className="text-sm text-muted">
            {c(`${n(refundLot.credits)}크레딧이 사라지고 ${formatMoney(refundLot.amount, lang)}을 돌려드려요.`, `${n(refundLot.credits)} credits are removed and ${formatMoney(refundLot.amount, lang)} is returned.`)}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => refunding.close()}>{c("취소", "Cancel")}</Button>
          <Button variant="danger" size="sm" disabled={busy} onClick={() => void refund()}>{c("환불", "Refund")}</Button>
        </div>
      </Dialog>
    </Block>
  );
}
