import { beforeEach, describe, expect, test, vi } from "vitest";

const LEGACY = "at://did:plc:owner/pub.leaflet.publication/3abc";
const STANDARD = "at://did:plc:owner/site.standard.publication/3abc";

const db = vi.hoisted(() => ({
  memberships: [] as Record<string, unknown>[],
  emails: [] as Record<string, unknown>[],
  readError: null as { message: string } | null,
}));
const deleteAtproto = vi.hoisted(() => vi.fn(async () => null));
const cancel = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: (table: string) => {
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      let patch: Record<string, unknown> | null = null;
      const query = {
        select: () => query,
        update: (p: Record<string, unknown>) => ((patch = p), query),
        insert: async () => ({ error: null }),
        eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), query),
        in: (k: string, v: unknown[]) => (
          filters.push((r) => v.includes(r[k])), query
        ),
        then: (resolve: (v: unknown) => unknown) => {
          if (table === "publication_memberships" && db.readError)
            return resolve({ data: null, error: db.readError });
          const rows =
            table === "publication_memberships" ? db.memberships : db.emails;
          const data = rows.filter((r) => filters.every((f) => f(r)));
          if (patch) for (const r of data) Object.assign(r, patch);
          return resolve({ data, error: null });
        },
      };
      return query;
    },
  },
}));
vi.mock("stripe/client", () => ({
  getStripe: () => ({ subscriptions: { cancel } }),
}));
vi.mock("src/subscriptions/atproto", () => ({
  deleteAtprotoSubscriptionForDid: deleteAtproto,
}));
vi.mock("app/api/oauth/[route]/afterSignInActions", () => ({}));
vi.mock("src/utils/postmarkSuppressions", () => ({}));
vi.mock("src/emailPosts/onSubscribe", () => ({}));
vi.mock("src/activeUserAnalytics", () => ({ trackUserEvent: () => {} }));
vi.mock("src/notifications", () => ({}));

import { fullUnsubscribe } from "./unsubscribe";

const identity = { id: "me", atp_did: "did:plc:me", email: "a@example.com" };
const membership = (publication: string, extra = {}) => ({
  id: publication,
  publication,
  identity_id: "me",
  status: "active",
  cancel_at_period_end: false,
  stripe_subscription_id: `sub-${publication}`,
  stripe_account_id: "acct",
  ...extra,
});

beforeEach(() => {
  db.memberships = [];
  db.emails = [];
  db.readError = null;
  vi.clearAllMocks();
});

describe.each([
  ["legacy page, migrated rows", LEGACY, STANDARD],
  ["migrated page, legacy rows", STANDARD, LEGACY],
])("%s", (_, page, stored) => {
  test("an active membership blocks unsubscribing", async () => {
    db.memberships = [membership(stored)];
    expect(await fullUnsubscribe({ publication: page, identity })).toEqual({
      ok: false,
      error: "membership_active",
    });
    expect(deleteAtproto).not.toHaveBeenCalled();
  });

  test("a membership pending cancellation needs confirmation, then ends", async () => {
    db.memberships = [membership(stored, { cancel_at_period_end: true })];
    const args = { publication: page, identity, allowStripeCancel: true };
    expect(await fullUnsubscribe(args)).toEqual({
      ok: false,
      error: "membership_pending_cancellation",
    });
    expect(cancel).not.toHaveBeenCalled();

    const confirmed = await fullUnsubscribe({
      ...args,
      cancelPaidImmediately: true,
    });
    expect(confirmed.ok).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(db.memberships[0].status).toBe("canceled");
  });

  test("email delivery is turned off", async () => {
    db.emails = [
      { id: "e", publication: stored, identity_id: "me", state: "confirmed" },
    ];
    await fullUnsubscribe({ publication: page, identity });
    expect(db.emails[0].state).toBe("unsubscribed");
  });
});

test("one active membership blocks ending the other", async () => {
  db.memberships = [
    membership(STANDARD, { cancel_at_period_end: true }),
    membership(LEGACY),
  ];
  const res = await fullUnsubscribe({
    publication: STANDARD,
    identity,
    cancelPaidImmediately: true,
    allowStripeCancel: true,
  });
  expect(res).toEqual({ ok: false, error: "membership_active" });
  expect(cancel).not.toHaveBeenCalled();
});

test("a failed membership read deletes nothing", async () => {
  db.readError = { message: "timeout" };
  const res = await fullUnsubscribe({ publication: STANDARD, identity });
  expect(res).toEqual({ ok: false, error: "database_error" });
  expect(deleteAtproto).not.toHaveBeenCalled();
});
