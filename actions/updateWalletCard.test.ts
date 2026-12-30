import { beforeEach, expect, test, vi } from "vitest";

let status: string;
let cancelAtPeriodEnd: boolean;
const rowUpdate = vi.fn();
const subUpdate = vi.fn();
const pay = vi.fn();

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: () => {
      const rows = {
        eq: () => rows,
        not: () => rows,
        then: (resolve: (v: unknown) => void) =>
          resolve({
            data: [
              {
                publication: "at://pub",
                status,
                stripe_subscription_id: "sub_1",
                stripe_account_id: "acct_1",
              },
            ],
          }),
      };
      return {
        select: () => rows,
        update: (value: unknown) => {
          rowUpdate(value);
          return { eq: async () => ({ error: null }) };
        },
      };
    },
  },
}));
vi.mock("stripe/client", () => ({
  getStripe: () => ({
    subscriptions: {
      update: subUpdate,
      retrieve: async () => ({
        status: "active",
        items: { data: [{ current_period_end: 1_800_000_000 }] },
      }),
    },
    invoices: { retrieve: async () => ({ status: "open" }), pay },
  }),
}));
vi.mock("stripe/wallet", () => ({
  getOrCreateWallet: async () => ({ stripe_customer_id: "cus_1" }),
  saveWalletCard: async () => ({ default_payment_method_id: "pm_new" }),
  getOrCreateConnectedCustomer: async () => "cus_connected",
  provisionCardOnAccount: async () => "pm_clone",
  walletSetupIntentCard: async () => ({ pmId: "pm_new", customerId: "cus_1" }),
}));
vi.mock("src/auth", () => ({
  getAuthIdentity: async () => ({ id: "reader" }),
}));
vi.mock("stripe/oneTime", () => ({}));
vi.mock("stripe/connect", () => ({}));
vi.mock("stripe/schedules", () => ({}));
vi.mock("actions/publications/subscribeToPublication", () => ({}));
vi.mock("actions/publications/subscribeEmail", () => ({}));
vi.mock("src/activeUserAnalytics", () => ({}));

import { updateWalletCardFromSetupIntent } from "./memberships";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  status = "past_due";
  cancelAtPeriodEnd = false;
  pay.mockResolvedValue({});
  subUpdate.mockImplementation(async () => ({
    id: "sub_1",
    status,
    cancel_at_period_end: cancelAtPeriodEnd,
    latest_invoice: "in_1",
  }));
});

const failed = async () => {
  const res = await updateWalletCardFromSetupIntent("seti_1");
  return res.ok ? res.value.failedPublications : res.error;
};

test("a new card pays the failed renewal and restores access", async () => {
  expect(await failed()).toEqual([]);
  expect(pay).toHaveBeenCalledWith(
    "in_1",
    expect.objectContaining({ payment_method: "pm_clone" }),
    { stripeAccount: "acct_1" },
  );
  expect(rowUpdate).toHaveBeenCalledWith(
    expect.objectContaining({ status: "active" }),
  );
});

test("a declined retry is reported and doesn't restore access", async () => {
  pay.mockRejectedValue(new Error("card_declined"));
  expect(await failed()).toEqual(["at://pub"]);
  expect(rowUpdate).not.toHaveBeenCalled();
});

test("a paid-up membership isn't charged", async () => {
  status = "active";
  expect(await failed()).toEqual([]);
  expect(subUpdate).toHaveBeenCalledOnce();
  expect(pay).not.toHaveBeenCalled();
});

test("a membership set to cancel isn't charged", async () => {
  cancelAtPeriodEnd = true;
  expect(await failed()).toEqual([]);
  expect(pay).not.toHaveBeenCalled();
});

test("an ended membership is skipped, not reported as failed", async () => {
  status = "canceled";
  expect(await failed()).toEqual([]);
  expect(subUpdate).not.toHaveBeenCalled();
});
