import { apiClient } from "../client";

export type CreditPack = { id: string; usd: number; amount: number; credits: number; bonusPercent: number };
export type Credits = {
  /** False until an app that can spend them is out; the page shows nothing then. */
  onSale: boolean;
  /** False when there is no subscription card to charge. */
  canBuy: boolean;
  packs: CreditPack[];
  available: number;
  /** Soonest to expire first. */
  lots: { id: string; credits: number; remaining: number; amount: number; boughtAt: string; expiresAt: string; refundable: boolean }[];
};

export const creditsService = {
  overview: async (): Promise<Credits> => (await apiClient.get("/credits")).data.data,
  /** `requestKey` is one purchase: sent again after a lost answer, it is never charged twice. */
  buy: async (input: { requestKey: string; pack: string; amount: number }): Promise<Credits> =>
    (await apiClient.post("/credits/purchase", input)).data.data,
  refund: async (lotId: string): Promise<Credits> =>
    (await apiClient.post(`/credits/lots/${encodeURIComponent(lotId)}/refund`)).data.data,
};
