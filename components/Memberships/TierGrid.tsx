"use client";
import { Fragment } from "react";
import { ButtonPrimary, ButtonSecondary } from "components/Buttons";
import { DotLoader } from "components/utils/DotLoader";
import { ToggleGroup } from "components/ToggleGroup";
import { CheckTiny } from "components/Icons/CheckTiny";
import { ClockTiny } from "components/Icons/ClockTiny";
import {
  membershipUnlocksGatedPost,
  widerReleaseReaches,
  type GatePolicy,
  type MembershipTiers,
  type PaidTier,
  type ResolvedPublicationMembership,
  type SubscriberTier,
  type WiderRelease,
  type MembershipCadence,
  formatPrice,
  priceLabel,
} from "src/membership";

export {
  formatPrice,
  priceLabel,
  tierBasePriceLabel,
  fromPriceLabel,
} from "src/membership";
import { TierDescription } from "components/Memberships/TierDescription";
import {
  centeredGridCellStyle,
  centeredGridStyle,
} from "src/utils/centeredGrid";
import { UnlockedTiny } from "components/Icons/UnlockedTiny";

// Stored tiers are always paid tiers now.
export type Tier = PaidTier;

export type MembershipPlan =
  | { kind: "subscriber"; tier: SubscriberTier }
  | { kind: "paid"; tier: PaidTier };

// "once" is what a one-time tier resolves to; the Monthly/Annual picker only
// ever holds "month" or "year".
export type Cadence = MembershipCadence;

export function tierPriceCents(tier: PaidTier, cadence: Cadence) {
  return tier.billing === "recurring" &&
    cadence === "year" &&
    tier.annual_price_cents != null
    ? tier.annual_price_cents
    : tier.price_cents;
}

export function tierPriceLabel(tier: PaidTier, cadence: Cadence) {
  return priceLabel(
    tierPriceCents(tier, cadence),
    effectiveCadence(tier, cadence),
  );
}

export function subscribeErrorMessage(error: string): string {
  switch (error) {
    case "already_member":
      return "You're already a member!";
    case "email_required":
      return "Add an email to your account before joining.";
    case "no_card":
      return "Please add a card to continue.";
    case "no_connected_account":
      return "This publication can't accept payments right now.";
    case "not_authenticated":
      return "Sign in to become a member.";
    default:
      return "We couldn't complete your join. Please try again!";
  }
}

export const effectiveCadence = (tier: PaidTier, cadence: Cadence): Cadence =>
  tier.billing === "one_time"
    ? "once"
    : tier.annual_price_cents != null && cadence === "year"
      ? "year"
      : "month";

export const membershipPlanKey = (plan: MembershipPlan) =>
  plan.kind === "subscriber" ? "subscriber" : plan.tier.id;

export function TierGrid(props: {
  tiers: MembershipTiers;
  cadence: Cadence;
  onCadenceChange: (cadence: Cadence) => void;
  busyPlan: string | null;
  currentMembership?: ResolvedPublicationMembership | null;
  gatePolicy?: GatePolicy | null;
  widerRelease?: WiderRelease | null;
  onSelectPlan: (plan: MembershipPlan) => void;
}) {
  const byPrice = (a: PaidTier, b: PaidTier) =>
    tierPriceCents(a, props.cadence) - tierPriceCents(b, props.cadence);
  const recurringTiers = props.tiers.paid
    .filter((t) => t.billing === "recurring")
    .sort(byPrice);
  const oneTimeTiers = props.tiers.paid
    .filter((t) => t.billing === "one_time")
    .sort(byPrice);
  const subscriberPlan: MembershipPlan = {
    kind: "subscriber",
    tier: props.tiers.subscriber,
  };
  const paidPlan = (tier: PaidTier): MembershipPlan => ({ kind: "paid", tier });
  // With both billing types, one-time tiers sit in their own row below the
  // subscriptions; with only one-time tiers they share the free tier's row.
  const planRows: MembershipPlan[][] =
    recurringTiers.length && oneTimeTiers.length
      ? [
          [subscriberPlan, ...recurringTiers.map(paidPlan)],
          oneTimeTiers.map(paidPlan),
        ]
      : [
          [
            subscriberPlan,
            ...recurringTiers.map(paidPlan),
            ...oneTimeTiers.map(paidPlan),
          ],
        ];
  const hasAnnual = recurringTiers.some((t) => t.annual_price_cents != null);
  const currentMembership = props.currentMembership;
  const currentPaidTier =
    currentMembership?.kind === "paid"
      ? props.tiers.paid.find((tier) => tier.id === currentMembership.tierId)
      : undefined;

  const paidLabel = (tier: PaidTier) => {
    const price = tierPriceLabel(tier, props.cadence);
    if (!currentMembership) return `Join for ${price}`;
    if (currentMembership.kind === "free") return `Upgrade for ${price}`;
    if (!currentPaidTier || currentPaidTier.billing !== tier.billing)
      return `Switch for ${price}`;
    if (tier.price_cents > currentPaidTier.price_cents)
      return `Upgrade for ${price}`;
    return `Change for ${price}`;
  };

  return (
    <>
      {hasAnnual && (
        <div className="flex justify-center pb-4">
          <ToggleGroup
            value={props.cadence}
            onChange={props.onCadenceChange}
            optionClassName="px-8"
            options={[
              { value: "month", label: "Monthly" },
              { value: "year", label: "Annual" },
            ]}
          />
        </div>
      )}

      {planRows.map((plans, rowIndex) => (
        <Fragment key={rowIndex}>
          {rowIndex > 0 && <hr className="border-border-light my-6" />}
          <div
            className="tierGroup sm:grid sm:gap-x-3 sm:gap-y-6 gap-6 flex flex-col w-full items-stretch min-h-0 grow"
            style={centeredGridStyle(plans.length)}
          >
            {plans.map((plan, index) => {
              const key = membershipPlanKey(plan);
              const current =
                plan.kind === "subscriber"
                  ? currentMembership?.kind === "free"
                  : currentMembership?.kind === "paid" &&
                    currentMembership.tierId === plan.tier.id;
              const resolvedMembership: ResolvedPublicationMembership =
                plan.kind === "subscriber"
                  ? { kind: "free" }
                  : { kind: "paid", tierId: plan.tier.id };
              return (
                <div
                  key={key}
                  style={centeredGridCellStyle(index, plans.length)}
                  className="tier opaque-container rounded-lg! relative flex flex-col p-4 pt-3 max-w-md w-full max-h-full"
                >
                  <div className="flex flex-col gap-1 grow min-h-0 overflow-y-scroll">
                    <h3 className="text-primary text-[20px]">
                      {plan.tier.name}
                    </h3>
                    {plan.tier.description && (
                      <div className="text-secondary text-sm leading-snug pb-3">
                        <TierDescription description={plan.tier.description} />
                      </div>
                    )}
                  </div>
                  <div className="tierJoinButton shrink-0 flex flex-col gap-2">
                    <hr className="border-border-light" />
                    {current ? (
                      <ButtonSecondary fullWidth type="button" disabled>
                        <span className="flex items-center gap-1">
                          <CheckTiny className="shrink-0" />
                          {plan.kind === "paid" &&
                          plan.tier.billing === "one_time"
                            ? "Purchased"
                            : "Subscribed"}
                        </span>
                      </ButtonSecondary>
                    ) : plan.kind === "subscriber" ? (
                      <ButtonSecondary
                        fullWidth
                        type="button"
                        disabled={props.busyPlan !== null}
                        onClick={() => props.onSelectPlan(plan)}
                      >
                        {props.busyPlan === key ? (
                          <DotLoader />
                        ) : currentMembership ? (
                          "Change to free"
                        ) : (
                          "Subscribe for free"
                        )}
                      </ButtonSecondary>
                    ) : (
                      <ButtonPrimary
                        fullWidth
                        type="button"
                        disabled={props.busyPlan !== null}
                        onClick={() => props.onSelectPlan(plan)}
                      >
                        {props.busyPlan === key ? (
                          <DotLoader />
                        ) : (
                          paidLabel(plan.tier)
                        )}
                      </ButtonPrimary>
                    )}
                  </div>
                  <PostUnlockIndicator
                    membership={resolvedMembership}
                    gatePolicy={props.gatePolicy}
                    widerRelease={props.widerRelease}
                  />
                </div>
              );
            })}
          </div>
        </Fragment>
      ))}
    </>
  );
}

function PostUnlockIndicator(props: {
  membership: ResolvedPublicationMembership;
  gatePolicy?: GatePolicy | null;
  widerRelease?: WiderRelease | null;
}) {
  if (!props.gatePolicy) return null;
  let label: React.ReactNode;
  if (membershipUnlocksGatedPost(props.membership, props.gatePolicy))
    label = (
      <>
        <UnlockedTiny className="w-3 h-3 shrink-0" />
        Unlocks post
      </>
    );
  else if (
    widerReleaseReaches(props.membership, props.gatePolicy, props.widerRelease)
  )
    label = (
      <>
        <ClockTiny className="w-3 h-3 shrink-0" />
        Unlocks on{" "}
        {new Date(props.widerRelease.at).toLocaleDateString(undefined, {
          month: "2-digit",
          day: "2-digit",
        })}
      </>
    );
  else return null;

  return (
    <div className="tierPostUnlockIndicator absolute -bottom-3.5 left-0 right-0 flex justify-center">
      <div className="opaque-container rounded-full! flex items-center gap-1 mx-auto px-2 py-0.5 text-xs font-bold text-accent-contrast">
        {label}
      </div>
    </div>
  );
}
