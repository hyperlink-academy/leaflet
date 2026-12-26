import type { Tier as SettingsTier } from "app/(app)/(identity)/lish/[did]/[publication]/dashboard/settings/MemberTierSettings";
import type { MyMembership } from "actions/memberships";
import type { MembershipTiers, PaidTier } from "src/membership";

// Mock data shared by the one-time-tiers harness pages.

export const PUB_DID = "did:plc:example";
export const PUB_RKEY = "test";
export const PUB = `at://${PUB_DID}/pub.leaflet.publication/${PUB_RKEY}`;
export const PUB_NAME = "Test Publication";
export const PUB_URL = "https://example.leaflet.pub";
// Always a few weeks out, so mock subscriptions never read as lapsed.
const today = new Date();
export const PERIOD_END = new Date(
  Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate() + 20,
  ),
).toISOString();

export const SUPPORTER: PaidTier = {
  id: "supporter",
  name: "Supporter",
  description: "Monthly support, members-only posts.",
  billing: "recurring",
  price_cents: 500,
  annual_price_cents: 5000,
};
export const PATRON: PaidTier = {
  id: "patron",
  name: "Patron",
  description: "Everything, plus our gratitude.",
  billing: "recurring",
  price_cents: 1500,
  annual_price_cents: 15000,
};
export const LIFETIME: PaidTier = {
  id: "lifetime",
  name: "Lifetime",
  description: "Pay once, read forever.",
  billing: "one_time",
  price_cents: 10000,
  annual_price_cents: null,
};
export const FOUNDER: PaidTier = {
  id: "founder",
  name: "Founder",
  description: "One payment, founding-member badge.",
  billing: "one_time",
  price_cents: 25000,
  annual_price_cents: null,
};
export const SUBSCRIBER = {
  name: "Free",
  description: "Get new posts by email.",
};

export type TierSet = "both" | "recurring" | "one_time";

export const TIER_SETS: Record<TierSet, MembershipTiers> = {
  both: {
    subscriber: SUBSCRIBER,
    paid: [SUPPORTER, PATRON, LIFETIME, FOUNDER],
  },
  recurring: { subscriber: SUBSCRIBER, paid: [SUPPORTER, PATRON] },
  one_time: { subscriber: SUBSCRIBER, paid: [LIFETIME, FOUNDER] },
};

export const TIER_SET_OPTIONS: { value: TierSet; label: string }[] = [
  { value: "both", label: "Both types" },
  { value: "recurring", label: "Subscriptions only" },
  { value: "one_time", label: "One-time only" },
];

export const settingsTier = (
  tier: PaidTier,
  members: number,
): SettingsTier => ({
  ...tier,
  currency: "usd",
  active: true,
  sort_order: 0,
  publication_memberships: [{ count: members }],
});

export const myMembership = (
  over: Partial<MyMembership> = {},
): MyMembership => ({
  id: "m1",
  publication: PUB,
  publicationName: PUB_NAME,
  publicationUrl: PUB_URL,
  tierId: SUPPORTER.id,
  tierName: SUPPORTER.name,
  billing: "recurring",
  priceCents: SUPPORTER.price_cents,
  annualPriceCents: SUPPORTER.annual_price_cents,
  cadence: "month",
  status: "active",
  currentPeriodEnd: PERIOD_END,
  cancelAtPeriodEnd: false,
  pendingPlan: null,
  ...over,
});

// The membership a reader holds right after buying or subscribing to `tier`.
export const membershipOn = (
  tier: PaidTier,
  cadence: "month" | "year" = "month",
  over: Partial<MyMembership> = {},
): MyMembership =>
  myMembership({
    tierId: tier.id,
    tierName: tier.name,
    billing: tier.billing,
    priceCents: tier.price_cents,
    annualPriceCents: tier.annual_price_cents,
    cadence: tier.billing === "one_time" ? "once" : cadence,
    currentPeriodEnd: tier.billing === "one_time" ? null : PERIOD_END,
    ...over,
  });
