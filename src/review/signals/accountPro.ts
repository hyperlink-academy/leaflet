import type { Signal } from "../types";

// Whether the account has Leaflet Pro: "paid" through Stripe, "granted" by an
// admin, or null. Either way someone stands behind the account, which a
// throwaway spam operation almost never arranges.
export const accountPro: Signal = {
  id: "account.pro",
  version: 1,
  cost: "cheap",
  async compute(account) {
    if (!account.pro) return { value: null };
    let paid = account.pro.source?.startsWith("stripe:") ?? false;
    return {
      value: paid ? "paid" : "granted",
      evidence: { source: account.pro.source },
    };
  },
};
