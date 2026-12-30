import type Stripe from "stripe";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { payPastDueRenewal } from "./pastDue";

const pay = vi.fn();
const retrieve = vi.fn();
vi.mock("stripe/client", () => ({
  getStripe: () => ({ invoices: { pay }, subscriptions: { retrieve } }),
}));

const sub = (fields: Partial<Stripe.Subscription>) =>
  ({
    id: "sub_1",
    status: "past_due",
    cancel_at_period_end: false,
    latest_invoice: "in_1",
    ...fields,
  }) as Stripe.Subscription;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("payPastDueRenewal", () => {
  test("pays the latest invoice with the new card on the connected account", async () => {
    retrieve.mockResolvedValue(sub({ status: "active" }));
    const result = await payPastDueRenewal(sub({}), "pm_new", "acct_1");
    expect(pay).toHaveBeenCalledExactlyOnceWith(
      "in_1",
      { payment_method: "pm_new", off_session: true },
      { stripeAccount: "acct_1" },
    );
    expect(result.status).toBe("active");
  });

  test("stays past due when the new card is declined", async () => {
    pay.mockRejectedValue(new Error("card_declined"));
    retrieve.mockResolvedValue(sub({}));
    const result = await payPastDueRenewal(sub({}), "pm_new", "acct_1");
    expect(result.status).toBe("past_due");
  });

  test("counts as recovered when a retry paid the invoice first", async () => {
    pay.mockRejectedValue(new Error("Invoice is already paid"));
    retrieve.mockResolvedValue(sub({ status: "active" }));
    const result = await payPastDueRenewal(sub({}), "pm_new", "acct_1");
    expect(result.status).toBe("active");
  });

  test.each([
    { status: "active" as const },
    { status: "trialing" as const },
    { cancel_at_period_end: true },
  ])("charges nothing for %o", async (fields) => {
    await payPastDueRenewal(sub(fields), "pm_new", "acct_1");
    expect(pay).not.toHaveBeenCalled();
  });
});
