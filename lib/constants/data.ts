import type { Lang } from "@/lib/i18n/config";

// Display names for every plan id, including hidden/grandfathered ones (used to
// label a user's current plan). Tier names are brand-ish and kept as-is in both
// languages. Prices, quotas, and which tiers are offered come from the backend
// catalog (/subscriptions/plans) — the single source of truth.
export const PLAN_NAMES: Record<string, string> = {
  free: "Free",
  student: "Student",
  light: "Light",
  creator: "Creator",
  premium: "Premium",
  pro: "Pro",
};

// How each billing status is labelled wherever a plan's state is shown. Shared
// so the home tile and the plan page can never disagree — they used to, and a
// user on Creator was told "Inactive" on one screen and "Active" on the other.
export const PLAN_STATUS_META: Record<
  string,
  { labelKey: string; color: "success" | "danger" | "warning" | "default" }
> = {
  active: { labelKey: "plan.statusActive", color: "success" },
  trialing: { labelKey: "plan.statusTrial", color: "success" },
  past_due: { labelKey: "plan.statusPastDue", color: "warning" },
  pending_cancel: { labelKey: "plan.statusCancelling", color: "warning" },
  paused: { labelKey: "plan.statusPaused", color: "default" },
  canceled: { labelKey: "plan.statusCancelled", color: "danger" },
  refunded: { labelKey: "plan.statusRefunded", color: "danger" },
  chargeback: { labelKey: "plan.statusChargeback", color: "danger" },
};

// Plan card copy per tier, per language — word for word what the homepage's
// pricing cards say (laskerstudio.com apps/site/content/landing/{ko,en}.ts),
// so the two never describe a plan differently. The backend owns prices and
// quotas; change both places together.
export type PlanCopy = {
  desc: string;
  quota: { amount: string; per?: string; note: string };
  includes: string;
  features: string[];
};

export const PLAN_COPY: Record<Lang, Record<string, PlanCopy>> = {
  en: {
    free: {
      desc: "14 days free from sign-up",
      quota: { amount: "30 min", note: "Footage read during the trial, reference videos included" },
      includes: "Core features",
      features: ["1 project", "1 Agent edit", "Video analysis and export", "Watermark on exports"],
    },
    light: {
      desc: "For a creator just getting started",
      quota: { amount: "180 min", per: "/ mo", note: "Footage read per month, reference videos included" },
      includes: "Everything in Free",
      features: ["5 projects a month", "No watermark"],
    },
    creator: {
      desc: "For the full-time solo creator shipping one or two a week",
      quota: { amount: "300 min", per: "/ mo", note: "Footage read per month, reference videos included" },
      includes: "Everything in Light",
      features: ["10 projects a month"],
    },
    business: {
      desc: "For in-house content teams and agencies making more video, faster",
      quota: { amount: "600 min", per: "/ editor · mo", note: "Pooled across the team, reference videos included" },
      includes: "Team plan",
      features: [
        "20 projects a month per editor",
        "1TB of shared team storage per editor",
        "Co-editing and comments",
        "Owner, Admin and Editor each use a paid seat",
        "One free Viewer per paid seat",
      ],
    },
  },
  ko: {
    free: {
      desc: "가입 후 14일 동안 무료 체험",
      quota: { amount: "30분", note: "체험 원본 영상 분량 (레퍼런스 영상 포함)" },
      includes: "핵심 기능",
      features: ["프로젝트 1개", "Agent 편집 1회", "영상 분석과 내보내기", "내보낸 영상에 워터마크 표시"],
    },
    light: {
      desc: "가볍게 시작하는 크리에이터",
      quota: { amount: "180분", per: "/ 월", note: "월 원본 영상 분량 (레퍼런스 영상 포함)" },
      includes: "Free의 모든 기능 포함",
      features: ["프로젝트 월 5개", "워터마크 없음"],
    },
    creator: {
      desc: "조연출 없이 주 1–2편을 만드는 1인 풀타임 크리에이터",
      quota: { amount: "300분", per: "/ 월", note: "월 원본 영상 분량 (레퍼런스 영상 포함)" },
      includes: "Light의 모든 기능 포함",
      features: ["프로젝트 월 10개"],
    },
    business: {
      desc: "더 많은 영상을 효율적으로 제작하고 싶은 사내 콘텐츠 제작팀과 에이전시",
      quota: { amount: "600분", per: "/ 편집자·월", note: "편집자 수만큼 합산해 팀이 함께 사용 (레퍼런스 영상 포함)" },
      includes: "팀 전용 플랜",
      features: [
        "편집자당 프로젝트 월 20개",
        "편집자당 1TB 팀 공용 클라우드",
        "공동 편집과 코멘트",
        "소유자·관리자·편집자 각각 유료 1석",
        "유료 1석당 뷰어 1명 무료",
      ],
    },
  },
};

/**
 * What each plan sells for and the list price it is 30% off (policy 2026-12-23;
 * won = dollars × 1,350). `sale` for Light and Creator is a check, not a source:
 * the backend catalog owns the price, and the struck list price is shown only
 * beside the price it belongs to. Business is quoted here before a team exists.
 */
export const PLAN_PRICES: Record<string, Record<string, { sale: number; list: number }>> = {
  light: { KRW: { sale: 60_750, list: 86_400 }, USD: { sale: 45, list: 64 } },
  creator: { KRW: { sale: 87_750, list: 125_550 }, USD: { sale: 65, list: 93 } },
  business: { KRW: { sale: 155_250, list: 221_400 }, USD: { sale: 115, list: 164 } },
};
export const LIST_DISCOUNT_PERCENT = 30;

// Format a catalog price. KRW is zero-decimal (amount is whole won); other
// currencies use the standard locale currency format.
export function formatPrice(currency: string, amount: number): string {
  if (currency === "KRW") return "₩" + amount.toLocaleString("ko-KR");
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(amount);
}
