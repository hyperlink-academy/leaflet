import type Stripe from "stripe";
import { beforeEach, describe, expect, test, vi } from "vitest";

const NEXT_MONTH = 1_800_000_000;

let row: { stripe_customer_id: string; stripe_subscription_id: string } | null;
let writeError: { code: string } | null;
let subs: Record<string, Stripe.Subscription>;
const upsert = vi.fn();
const checkoutCreate = vi.fn();
const portalCreate = vi.fn();

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: (table: string) => {
      const read = {
        eq: () => read,
        maybeSingle: async () => ({ data: row, error: null }),
      };
      return {
        select: () => read,
        upsert: async (value: unknown) => {
          upsert(table, value);
          return { error: writeError };
        },
      };
    },
  },
}));
vi.mock("stripe/client", () => ({
  getStripe: () => ({
    subscriptions: {
      retrieve: async (id: string) => {
        if (!subs[id])
          throw Object.assign(new Error("missing"), {
            code: "resource_missing",
          });
        return subs[id];
      },
      list: async () => ({ data: Object.values(subs) }),
    },
    prices: { list: async () => ({ data: [{ id: "price_1" }] }) },
    checkout: { sessions: { create: checkoutCreate } },
    billingPortal: { sessions: { create: portalCreate } },
  }),
}));
vi.mock("src/auth", () => ({
  getAuthIdentity: async () => ({ id: "reader", email: "a@example.com" }),
}));

import { createCheckoutSession } from "actions/createCheckoutSession";
import { recordProSubscription } from "./proSubscription.server";

function sub(
  id: string,
  status: Stripe.Subscription.Status,
  cancel_at_period_end = false,
) {
  return {
    id,
    status,
    cancel_at_period_end,
    customer: "cus_1",
    items: {
      data: [
        { current_period_end: NEXT_MONTH, price: { lookup_key: "pro_month" } },
      ],
    },
  } as unknown as Stripe.Subscription;
}

const written = (table: string) =>
  upsert.mock.calls.filter(([t]) => t === table).map(([, value]) => value);

beforeEach(() => {
  row = null;
  writeError = null;
  subs = {};
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  checkoutCreate.mockResolvedValue({ url: "https://stripe/checkout" });
  portalCreate.mockResolvedValue({ url: "https://stripe/portal" });
});

describe("recordProSubscription", () => {
  test.each(["active", "trialing"] as const)(
    "a %s subscription grants Pro until the period ends",
    async (status) => {
      await recordProSubscription(sub("sub_1", status), "reader");
      expect(written("user_subscriptions")).toHaveLength(1);
      expect(written("user_entitlements")[0]).toContainEqual(
        expect.objectContaining({
          entitlement_key: "publication_analytics",
          expires_at: new Date(NEXT_MONTH * 1000).toISOString(),
        }),
      );
    },
  );

  test.each([
    "incomplete",
    "incomplete_expired",
    "past_due",
    "unpaid",
    "paused",
    "canceled",
  ] as const)("a %s subscription is recorded but grants nothing", async (s) => {
    await recordProSubscription(sub("sub_1", s), "reader");
    expect(written("user_subscriptions")[0]).toMatchObject({ status: s });
    expect(written("user_entitlements")).toHaveLength(0);
  });

  describe("when another subscription is tracked", () => {
    beforeEach(() => {
      row = { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_old" };
    });

    test("a second live one doesn't replace it, and is reported", async () => {
      subs.sub_old = sub("sub_old", "active");
      await recordProSubscription(sub("sub_new", "active"), "reader");
      expect(upsert).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining("two billable subscriptions"),
      );
    });

    test("an unpaid checkout or stale event doesn't replace it", async () => {
      await recordProSubscription(sub("sub_new", "incomplete"), "reader");
      await recordProSubscription(sub("sub_new", "canceled"), "reader");
      expect(upsert).not.toHaveBeenCalled();
    });

    test.each([
      ["ended", sub("sub_old", "canceled")],
      ["ending", sub("sub_old", "active", true)],
      ["gone from Stripe", null],
    ])("a live one replaces one that is %s", async (_, old) => {
      if (old) subs.sub_old = old;
      await recordProSubscription(sub("sub_new", "active"), "reader");
      expect(written("user_subscriptions")[0]).toMatchObject({
        stripe_subscription_id: "sub_new",
      });
      expect(written("user_entitlements")).toHaveLength(1);
    });
  });

  test("a deleted identity doesn't make Stripe redeliver", async () => {
    writeError = { code: "23503" };
    await recordProSubscription(sub("sub_1", "active"), "gone");
    expect(written("user_entitlements")).toHaveLength(0);
  });

  test("other write failures do", async () => {
    writeError = { code: "57014" };
    await expect(
      recordProSubscription(sub("sub_1", "active"), "reader"),
    ).rejects.toBeTruthy();
  });
});

describe("createCheckoutSession", () => {
  test.each(["active", "trialing", "past_due", "unpaid", "paused"] as const)(
    "sends a reader with a %s subscription to the billing portal",
    async (status) => {
      row = { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" };
      subs.sub_1 = sub("sub_1", status);
      expect(await createCheckoutSession("month", "/home")).toEqual({
        ok: true,
        value: { url: "https://stripe/portal" },
      });
      expect(checkoutCreate).not.toHaveBeenCalled();
    },
  );

  test("lets a lapsed subscriber buy again as the same customer", async () => {
    row = { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" };
    subs.sub_1 = sub("sub_1", "incomplete");
    await createCheckoutSession("month", "/home");
    expect(checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "cus_1" }),
    );
  });

  test("leaves Stripe's session placeholder unencoded", async () => {
    await createCheckoutSession("month", "/home?a=1");
    const { success_url } = checkoutCreate.mock.calls[0][0];
    expect(success_url).toMatch(/&session_id=\{CHECKOUT_SESSION_ID\}$/);
    expect(new URL(success_url).searchParams.get("return")).toBe("/home?a=1");
  });
});
