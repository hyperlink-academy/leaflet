import { describe, expect, test } from "vitest";
import {
  isEntitledToGatedPost,
  membershipUnlocksGatedPost,
  pickActiveMembership,
} from "src/membership";
import { deriveSubscriptionState } from "src/subscriptions/state";

const publication = "at://did:plc:publisher/pub.leaflet.publication/example";

describe("publication subscription and membership state", () => {
  test("an existing subscriber is a free member", () => {
    const subscription = deriveSubscriptionState(publication, {
      subscriptions: [{ publication }],
    });

    expect(subscription).toMatchObject({
      subscribed: true,
      membership: { kind: "free" },
    });
  });

  const migrated = "at://did:plc:publisher/site.standard.publication/example";
  test.each([
    { page: publication, row: migrated },
    { page: migrated, row: publication },
  ])("a page at $page counts a subscription to $row", ({ page, row }) => {
    expect(
      deriveSubscriptionState(page, { subscriptions: [{ publication: row }] })
        .atprotoSubscribed,
    ).toBe(true);
  });

  test("a confirmed email-only subscriber resolves the same way", () => {
    const subscription = deriveSubscriptionState(publication, {
      emailSubscribers: [{ publication, state: "confirmed" }],
    });

    expect(subscription.membership).toEqual({ kind: "free" });
  });

  test("an active paid row becomes the explicit membership and counts as subscribed", () => {
    const subscription = deriveSubscriptionState(publication, {
      memberships: [
        {
          publication,
          tier: "supporter",
          status: "active",
          current_period_end: null,
        },
      ],
    });

    expect(subscription.subscribed).toBe(true);
    expect(subscription.membership).toEqual({
      kind: "paid",
      tierId: "supporter",
    });
  });

  test("an inactive paid row falls back to free only while subscribed", () => {
    const subscription = deriveSubscriptionState(publication, {
      subscriptions: [{ publication }],
      memberships: [
        {
          publication,
          tier: "supporter",
          status: "canceled",
          current_period_end: null,
        },
      ],
    });

    expect(subscription.membership).toEqual({ kind: "free" });
  });

  test("an inactive paid row without a subscription is not a membership", () => {
    const subscription = deriveSubscriptionState(publication, {
      memberships: [
        {
          publication,
          tier: "supporter",
          status: "canceled",
          current_period_end: null,
        },
      ],
    });

    expect(subscription.subscribed).toBe(false);
    expect(subscription.membership).toBeNull();
  });

  test("email and paid rows count under either publication uri", () => {
    const paid = { tier: "t", status: "active", current_period_end: null };
    expect(
      deriveSubscriptionState(migrated, {
        emailSubscribers: [{ publication, state: "confirmed" }],
        memberships: [{ publication, ...paid }],
      }),
    ).toMatchObject({
      subscribed: true,
      emailEnabled: true,
      membership: { kind: "paid" },
    });
  });

  test.each([
    ["bronze", "gold"],
    ["gold", "bronze"],
  ])("every active tier unlocks its posts (%s row first)", (...tiers) => {
    const memberships = tiers.map((tier) => ({
      publication: tier === "gold" ? migrated : publication,
      tier,
      status: "active",
      current_period_end: null,
    }));
    for (const uri of [publication, migrated]) {
      const { membership } = deriveSubscriptionState(uri, { memberships });
      expect(membership).toMatchObject({
        tierId: uri === migrated ? "gold" : "bronze",
      });
      const unlocks = (tierIds: string[]) =>
        membershipUnlocksGatedPost(membership, { audience: "tiers", tierIds });
      expect(unlocks(["gold"])).toBe(true);
      expect(unlocks(["bronze"])).toBe(true);
      expect(unlocks(["silver"])).toBe(false);
      expect(unlocks([])).toBe(false);
      // The path getUnlockedPost takes.
      expect(
        isEntitledToGatedPost({
          viewerDid: null,
          ownerDid: null,
          contributors: [],
          paidMembership: pickActiveMembership(memberships, uri),
          gatePolicy: { audience: "tiers", tierIds: ["gold"] },
        }),
      ).toBe(true);
    }
  });

  test("a lapsed tier under the other uri unlocks nothing", () => {
    const { membership } = deriveSubscriptionState(migrated, {
      memberships: [
        {
          publication,
          tier: "gold",
          status: "canceled",
          current_period_end: null,
        },
        {
          publication: migrated,
          tier: "bronze",
          status: "active",
          current_period_end: null,
        },
      ],
    });
    expect(
      membershipUnlocksGatedPost(membership, {
        audience: "tiers",
        tierIds: ["gold"],
      }),
    ).toBe(false);
  });
});
