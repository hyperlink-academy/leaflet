"use server";

import type Stripe from "stripe";
import { getAuthIdentity } from "src/auth";
import { getStripe } from "stripe/client";
import { releaseSchedule } from "stripe/schedules";
import { supabaseServerClient } from "supabase/serverClient";
import {
  getOrCreateWallet,
  saveWalletCard,
  getOrCreateConnectedCustomer,
  provisionCardOnAccount,
  walletCheckoutSessionCard,
  walletSetupIntentCard,
  type WalletRow,
} from "stripe/wallet";
import { getPublicationURL } from "src/utils/getPublicationURL";
import { subscribeToPublication } from "actions/publications/subscribeToPublication";
import { requestPublicationEmailSubscription } from "actions/publications/subscribeEmail";
import { Ok, Err, type Result } from "src/result";
import { PLATFORM_FEE_BPS } from "stripe/connect";
import {
  applyPaidOneTimeInvoice,
  chargeOneTimeInvoice,
  retirePendingMembershipCharges,
} from "stripe/oneTime";
import {
  isActiveMembership,
  toTierBilling,
  type MembershipCadence,
  type TierBilling,
} from "src/membership";
import { trackUserEvent } from "src/activeUserAnalytics";

type MembershipError =
  | "not_authenticated"
  | "not_found"
  | "tier_not_found"
  | "already_on_plan"
  | "no_card"
  | "stripe_error";

async function loadOwnedMembership(identityId: string, membershipId: string) {
  const { data } = await supabaseServerClient
    .from("publication_memberships")
    .select("*")
    .eq("id", membershipId)
    .eq("identity_id", identityId)
    .maybeSingle();
  return data;
}

async function setCancelAtPeriodEnd(
  membershipId: string,
  cancel: boolean,
): Promise<Result<null, MembershipError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("not_authenticated");
  const m = await loadOwnedMembership(identity.id, membershipId);
  if (!m?.stripe_subscription_id || !m.stripe_account_id)
    return Err("not_found");
  try {
    const stripe = getStripe();
    const opts = { stripeAccount: m.stripe_account_id };
    // Stripe refuses cancellation changes on a subscription a schedule (a
    // pending downgrade) manages; either toggle supersedes that downgrade.
    const sub = await stripe.subscriptions.retrieve(
      m.stripe_subscription_id,
      opts,
    );
    await releaseSchedule(sub, opts);
    await stripe.subscriptions.update(
      m.stripe_subscription_id,
      { cancel_at_period_end: cancel },
      opts,
    );
    await supabaseServerClient
      .from("publication_memberships")
      .update({
        cancel_at_period_end: cancel,
        pending_tier: null,
        pending_cadence: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", membershipId);
    return Ok(null);
  } catch (e) {
    console.error("[memberships] cancel toggle failed:", e);
    return Err("stripe_error");
  }
}

export async function cancelMembership(
  membershipId: string,
): Promise<Result<null, MembershipError>> {
  return setCancelAtPeriodEnd(membershipId, true);
}

export async function resumeMembership(
  membershipId: string,
): Promise<Result<null, MembershipError>> {
  return setCancelAtPeriodEnd(membershipId, false);
}

async function publicationHasNewsletter(publicationUri: string) {
  const { data } = await supabaseServerClient
    .from("publication_newsletter_settings")
    .select("enabled")
    .eq("publication", publicationUri)
    .maybeSingle();
  return !!data?.enabled;
}

export async function changeMembershipToFree(args: {
  membershipId: string;
  publicationUri: string;

  newsletterMode?: boolean;
}): Promise<Result<{ subscribed: boolean }, MembershipError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("not_authenticated");

  // A one-time membership has no period to run out, so leaving it ends
  // access now. Nothing is refunded.
  const m = await loadOwnedMembership(identity.id, args.membershipId);
  if (m?.cadence === "once") {
    const { error } = await supabaseServerClient
      .from("publication_memberships")
      .update({ status: "canceled", updated_at: new Date().toISOString() })
      .eq("id", m.id);
    if (error) {
      console.error("[memberships] one-time cancel failed:", error);
      return Err("stripe_error");
    }
  } else {
    const cancelled = await setCancelAtPeriodEnd(args.membershipId, true);
    if (!cancelled.ok) return cancelled;
  }

  const newsletterMode =
    args.newsletterMode ??
    (await publicationHasNewsletter(args.publicationUri));

  try {
    if (newsletterMode && identity.email) {
      const res = await requestPublicationEmailSubscription(
        args.publicationUri,
        identity.email,
      );
      return Ok({ subscribed: res.ok });
    }
    if (identity.atp_did) {
      const res = await subscribeToPublication(args.publicationUri);
      return Ok({ subscribed: res.success });
    }
    return Ok({ subscribed: false });
  } catch (e) {
    console.error("[memberships] free subscription after downgrade failed:", e);
    return Ok({ subscribed: false });
  }
}

type ChangeArgs = {
  membershipId: string;
  tierId: string;
  // Ignored when the target tier is one-time.
  cadence: MembershipCadence;
};

// Switching between a subscription and a one-time tier (or between one-time
// tiers) charges the new plan in full, right away, with no credit for what
// the reader already paid.
export type CrossBillingSwitch =
  | "to_one_time"
  | "to_recurring"
  | "one_time_to_one_time";

async function loadCrossBillingChange(
  identityId: string,
  args: ChangeArgs,
): Promise<Result<
  {
    m: NonNullable<Awaited<ReturnType<typeof loadOwnedMembership>>>;
    tier: {
      id: string;
      price_cents: number;
      annual_price_cents: number | null;
      stripe_price_id: string | null;
      stripe_price_annual_id: string | null;
      billing: TierBilling;
    };
    switchKind: CrossBillingSwitch;
    cadence: MembershipCadence;
    priceId: string;
    amountCents: number;
  },
  MembershipError
> | null> {
  const m = await loadOwnedMembership(identityId, args.membershipId);
  if (!m?.stripe_account_id) return Err("not_found");
  const { data: row } = await supabaseServerClient
    .from("publication_membership_tiers")
    .select(
      "id, billing, price_cents, annual_price_cents, stripe_price_id, stripe_price_annual_id",
    )
    .eq("id", args.tierId)
    .eq("publication", m.publication)
    .eq("active", true)
    .maybeSingle();
  if (!row) return Err("tier_not_found");
  const tier = { ...row, billing: toTierBilling(row.billing) };
  const fromOneTime = m.cadence === "once";
  if (!fromOneTime && tier.billing === "recurring") return null;
  if (fromOneTime && tier.id === m.tier && isActiveMembership(m))
    return Err("already_on_plan");

  const cadence: MembershipCadence =
    tier.billing === "one_time"
      ? "once"
      : args.cadence === "year" && tier.annual_price_cents != null
        ? "year"
        : "month";
  const priceId =
    cadence === "year" ? tier.stripe_price_annual_id : tier.stripe_price_id;
  if (!priceId) return Err("tier_not_found");
  return Ok({
    m,
    tier,
    cadence,
    priceId,
    amountCents:
      cadence === "year" ? tier.annual_price_cents! : tier.price_cents,
    switchKind:
      tier.billing === "recurring"
        ? "to_recurring"
        : fromOneTime
          ? "one_time_to_one_time"
          : "to_one_time",
  });
}

async function provisionWalletCard(
  identity: NonNullable<Awaited<ReturnType<typeof getAuthIdentity>>>,
  stripeAccount: string,
): Promise<Result<{ customerId: string; paymentMethodId: string }, "no_card">> {
  const wallet = await getOrCreateWallet(identity);
  if (!wallet.default_payment_method_id) return Err("no_card");
  const customerId = await getOrCreateConnectedCustomer(
    identity,
    stripeAccount,
  );
  const paymentMethodId = await provisionCardOnAccount({
    walletPmId: wallet.default_payment_method_id,
    platformCustomerId: wallet.stripe_customer_id,
    connectedCustomerId: customerId,
    stripeAccount,
  });
  return Ok({ customerId, paymentMethodId });
}

async function applyCrossBillingChange(
  identity: NonNullable<Awaited<ReturnType<typeof getAuthIdentity>>>,
  change: Extract<
    NonNullable<Awaited<ReturnType<typeof loadCrossBillingChange>>>,
    { ok: true }
  >["value"],
): Promise<Result<MembershipChangeResult, MembershipError>> {
  const { m, tier, cadence, priceId } = change;
  const stripeAccount = m.stripe_account_id!;
  const card = await provisionWalletCard(identity, stripeAccount);
  if (!card.ok) return card;
  const replaces = m.stripe_subscription_id ?? m.stripe_invoice_id ?? undefined;
  const wasActive = isActiveMembership(m);

  // An earlier switch attempt the reader never paid would otherwise stay
  // payable from its hosted page after this one charges. Its id also makes
  // this attempt's idempotency key new: a replay of the old key would be
  // rejected, since each attempt clones a fresh payment method.
  const [lastAttempt] = await retirePendingMembershipCharges({
    stripeAccount,
    customerId: card.value.customerId,
    publication: m.publication,
  });
  const attemptKey = `${replaces ?? "none"}-${lastAttempt ?? "first"}`;

  if (tier.billing === "one_time") {
    const invoice = await chargeOneTimeInvoice({
      stripeAccount,
      customerId: card.value.customerId,
      paymentMethodId: card.value.paymentMethodId,
      priceId,
      priceCents: tier.price_cents,
      metadata: {
        publication: m.publication,
        tier_id: tier.id,
        identity_id: identity.id,
        replaces,
      },
      idempotencyKey: `membership-switch-${m.id}-${tier.id}-${attemptKey}`,
    });
    // Until it's paid, the reader stays on their current plan; paying on the
    // hosted page completes the switch through the invoice webhook.
    if (invoice.status !== "paid") {
      if (!invoice.hosted_invoice_url) return Err("stripe_error");
      return Ok({
        immediate: false,
        effectiveDate: null,
        hostedInvoiceUrl: invoice.hosted_invoice_url,
      });
    }
    const applied = await applyPaidOneTimeInvoice(invoice, stripeAccount);
    if (applied?.activated)
      trackUserEvent(identity, "join_membership", {
        publication: m.publication,
        tier: tier.id,
        cadence,
      });
    return Ok({ immediate: true, effectiveDate: null, hostedInvoiceUrl: null });
  }

  // One-time → subscription. The row keeps the one-time purchase until the
  // subscription is live; if the first charge needs the hosted page, the
  // webhook's reconciliation hands the row over (it matches `replaces`).
  const subscription = await getStripe().subscriptions.create(
    {
      customer: card.value.customerId,
      items: [{ price: priceId }],
      application_fee_percent: PLATFORM_FEE_BPS / 100,
      default_payment_method: card.value.paymentMethodId,
      payment_settings: { save_default_payment_method: "off" },
      metadata: {
        kind: "publication_membership",
        publication: m.publication,
        tier_id: tier.id,
        identity_id: identity.id,
        cadence,
        ...(replaces ? { replaces } : {}),
      },
      expand: ["latest_invoice"],
    },
    {
      stripeAccount,
      idempotencyKey: `membership-switch-${m.id}-${tier.id}-${cadence}-${attemptKey}`,
    },
  );
  if (subscription.status !== "active" && subscription.status !== "trialing") {
    const invoice =
      typeof subscription.latest_invoice === "object"
        ? subscription.latest_invoice
        : null;
    if (!invoice?.hosted_invoice_url) return Err("stripe_error");
    return Ok({
      immediate: false,
      effectiveDate: null,
      hostedInvoiceUrl: invoice.hosted_invoice_url,
    });
  }
  const periodEnd = subscription.items.data[0]?.current_period_end ?? 0;
  const { error } = await supabaseServerClient
    .from("publication_memberships")
    .update({
      tier: tier.id,
      cadence,
      stripe_customer_id: card.value.customerId,
      stripe_subscription_id: subscription.id,
      stripe_invoice_id: null,
      stripe_price_id: priceId,
      status: subscription.status,
      current_period_end: periodEnd
        ? new Date(periodEnd * 1000).toISOString()
        : null,
      cancel_at_period_end: false,
      pending_tier: null,
      pending_cadence: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", m.id);
  // The subscription is billing either way; the webhook reconciles the row.
  if (error) console.error("[memberships] switch row update failed:", error);
  if (!wasActive)
    trackUserEvent(identity, "join_membership", {
      publication: m.publication,
      tier: tier.id,
      cadence,
    });
  return Ok({ immediate: true, effectiveDate: null, hostedInvoiceUrl: null });
}

type RecurringChangeArgs = ChangeArgs & { cadence: "month" | "year" };

const recurringArgs = (args: ChangeArgs): RecurringChangeArgs => ({
  ...args,
  cadence: args.cadence === "year" ? "year" : "month",
});

async function resolveChangeTarget(
  identityId: string,
  args: RecurringChangeArgs,
) {
  const m = await loadOwnedMembership(identityId, args.membershipId);
  if (!m?.stripe_subscription_id || !m.stripe_account_id)
    return Err("not_found" as const);

  const { data: tier } = await supabaseServerClient
    .from("publication_membership_tiers")
    .select("*")
    .eq("id", args.tierId)
    .eq("publication", m.publication)
    .eq("active", true)
    .maybeSingle();
  if (!tier) return Err("tier_not_found" as const);
  const priceId =
    args.cadence === "year"
      ? tier.stripe_price_annual_id
      : tier.stripe_price_id;
  if (!priceId) return Err("tier_not_found" as const);

  const sub = await getStripe().subscriptions.retrieve(
    m.stripe_subscription_id,
    { stripeAccount: m.stripe_account_id },
  );
  const item = sub.items.data[0];
  if (!item) return Err("stripe_error" as const);

  return Ok({
    stripeAccount: m.stripe_account_id,
    subscriptionId: m.stripe_subscription_id,
    tier,
    priceId,
    sub,
    itemId: item.id,
    currentPeriodEnd: item.current_period_end ?? null,
    // Repricing across intervals has to reset the billing cycle so the new
    // interval starts now instead of stacking on the old period's end.
    intervalChanged: item.price.recurring?.interval !== args.cadence,
  });
}

type ChangeTarget = Extract<
  Awaited<ReturnType<typeof resolveChangeTarget>>,
  { ok: true }
>["value"];

export type MembershipChangePreview = {
  // Charged now, prorated, vs. applied when the current period ends.
  immediate: boolean;
  // Set for switches that involve a one-time tier: charged in full now, no
  // proration or credit.
  switchKind?: CrossBillingSwitch;
  // Prorated difference before any account credit; 0 means a same-price switch.
  totalCents: number;
  amountDueCents: number;
  currency: string;
  effectiveDate: string | null;
};

// Whether the switch would refund anything decides how it's applied: a plan
// that costs the same or more is charged now, prorated for the rest of the
// period; one that costs less waits for the period to end — like cancelling
// does — instead of leaving a credit to burn down on future invoices.
async function previewChange(
  t: ChangeTarget,
): Promise<MembershipChangePreview> {
  const preview = await getStripe().invoices.createPreview(
    {
      subscription: t.subscriptionId,
      subscription_details: {
        items: [{ id: t.itemId, price: t.priceId }],
        proration_behavior: "always_invoice",
        billing_cycle_anchor: t.intervalChanged ? "now" : "unchanged",
      },
    },
    { stripeAccount: t.stripeAccount },
  );
  const immediate = preview.total >= 0;
  return {
    immediate,
    totalCents: preview.total,
    amountDueCents: immediate ? preview.amount_due : 0,
    currency: preview.currency,
    effectiveDate: t.currentPeriodEnd
      ? new Date(t.currentPeriodEnd * 1000).toISOString()
      : null,
  };
}

export async function previewMembershipChange(
  args: ChangeArgs,
): Promise<Result<MembershipChangePreview, MembershipError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("not_authenticated");
  try {
    const cross = await loadCrossBillingChange(identity.id, args);
    if (cross && !cross.ok) return cross;
    if (cross)
      return Ok({
        immediate: true,
        switchKind: cross.value.switchKind,
        totalCents: cross.value.amountCents,
        amountDueCents: cross.value.amountCents,
        currency: "usd",
        effectiveDate: null,
      });
    const resolved = await resolveChangeTarget(
      identity.id,
      recurringArgs(args),
    );
    if (!resolved.ok) return resolved;
    return Ok(await previewChange(resolved.value));
  } catch (e) {
    console.error("[memberships] change preview failed:", e);
    return Err("stripe_error");
  }
}

export type MembershipChangeResult = Pick<
  MembershipChangePreview,
  "immediate" | "effectiveDate"
> & {
  // The new plan's first charge needs the reader on Stripe's hosted invoice
  // page; they stay on their current plan until it's paid.
  hostedInvoiceUrl?: string | null;
};

export async function changeMembership(
  changeArgs: ChangeArgs,
): Promise<Result<MembershipChangeResult, MembershipError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("not_authenticated");

  try {
    const cross = await loadCrossBillingChange(identity.id, changeArgs);
    if (cross && !cross.ok) return cross;
    if (cross) return await applyCrossBillingChange(identity, cross.value);
    const args = recurringArgs(changeArgs);
    const resolved = await resolveChangeTarget(identity.id, args);
    if (!resolved.ok) return resolved;
    const t = resolved.value;
    const stripe = getStripe();
    const opts = { stripeAccount: t.stripeAccount };
    const preview = await previewChange(t);
    const metadata = {
      ...t.sub.metadata,
      tier_id: t.tier.id,
      cadence: args.cadence,
    };

    if (preview.immediate) {
      // A declined or authentication-requiring proration charge throws and
      // leaves the subscription on its current price, instead of switching
      // the plan with an unpaid invoice behind it.
      await stripe.subscriptions.update(
        t.subscriptionId,
        {
          items: [{ id: t.itemId, price: t.priceId }],
          proration_behavior: "always_invoice",
          billing_cycle_anchor: t.intervalChanged ? "now" : "unchanged",
          payment_behavior: "error_if_incomplete",
          metadata,
        },
        opts,
      );
      // Any previously scheduled downgrade is superseded by this change, but
      // only once it has gone through; a failed charge keeps it.
      await releaseSchedule(t.sub, opts);
      const { error } = await supabaseServerClient
        .from("publication_memberships")
        .update({
          tier: t.tier.id,
          cadence: args.cadence,
          stripe_price_id: t.priceId,
          pending_tier: null,
          pending_cadence: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", args.membershipId);
      if (error) throw error;
    } else {
      // from_subscription refuses a subscription already on a schedule.
      await releaseSchedule(t.sub, opts);
      const schedule = await stripe.subscriptionSchedules.create(
        { from_subscription: t.subscriptionId },
        opts,
      );
      const current = schedule.phases[0];
      // A phase transition writes the phase's metadata onto the subscription,
      // and from_subscription doesn't carry the existing metadata over, so
      // both phases spell it out.
      await stripe.subscriptionSchedules.update(
        schedule.id,
        {
          end_behavior: "release",
          phases: [
            {
              start_date: current.start_date,
              end_date: current.end_date,
              items: current.items.map((i) => ({
                price: typeof i.price === "string" ? i.price : i.price.id,
                quantity: i.quantity,
              })),
              metadata: t.sub.metadata,
            },
            {
              items: [{ price: t.priceId, quantity: 1 }],
              duration: { interval: args.cadence, interval_count: 1 },
              proration_behavior: "none",
              metadata,
            },
          ],
        },
        opts,
      );
      const { error } = await supabaseServerClient
        .from("publication_memberships")
        .update({
          pending_tier: t.tier.id,
          pending_cadence: args.cadence,
          updated_at: new Date().toISOString(),
        })
        .eq("id", args.membershipId);
      if (error) throw error;
    }
    return Ok({
      immediate: preview.immediate,
      effectiveDate: preview.effectiveDate,
    });
  } catch (e) {
    console.error("[memberships] change failed:", e);
    return Err("stripe_error");
  }
}

export async function updateWalletCard(
  sessionId: string,
): Promise<Result<{ failedPublications: string[] }, MembershipError>> {
  return applyNewWalletCard(() => walletCheckoutSessionCard(sessionId));
}

export async function updateWalletCardFromSetupIntent(
  setupIntentId: string,
): Promise<Result<{ failedPublications: string[] }, MembershipError>> {
  return applyNewWalletCard(() => walletSetupIntentCard(setupIntentId));
}

// Swapping the card doesn't make Stripe retry a renewal that already failed, so
// without this the reader stays locked out until the next scheduled retry. A
// membership the reader has cancelled isn't charged again. Paying the latest
// invoice is what reactivates a past_due subscription.
async function payFailedRenewal(
  sub: Stripe.Subscription,
  paymentMethodId: string,
  stripeAccount: string,
) {
  if (sub.status !== "past_due" && sub.status !== "unpaid") return;
  if (sub.cancel_at_period_end || !sub.latest_invoice) return;
  const stripe = getStripe();
  const opts = { stripeAccount };
  const invoiceId =
    typeof sub.latest_invoice === "string"
      ? sub.latest_invoice
      : sub.latest_invoice.id!;
  const invoice = await stripe.invoices.retrieve(invoiceId, opts);
  if (invoice.status !== "open") return;
  await stripe.invoices.pay(
    invoiceId,
    { payment_method: paymentMethodId, off_session: true },
    opts,
  );

  // The invoice webhook writes this too; doing it here means access is back by
  // the time the page refreshes. The reader has been charged either way, so a
  // failure here isn't theirs to retry.
  try {
    const paid = await stripe.subscriptions.retrieve(sub.id, opts);
    const periodEnd = paid.items.data[0]?.current_period_end ?? 0;
    const { error } = await supabaseServerClient
      .from("publication_memberships")
      .update({
        status: paid.status,
        current_period_end: periodEnd
          ? new Date(periodEnd * 1000).toISOString()
          : null,
        updated_at: new Date().toISOString(),
      })
      .eq("stripe_subscription_id", sub.id);
    if (error) throw error;
  } catch (e) {
    console.error("[memberships] recovered membership refresh failed:", e);
  }
}

// Save a newly collected card as the wallet default, then re-clone it onto
// every membership's connected account so renewals bill the new card.
async function applyNewWalletCard(
  getCard: () => Promise<{ pmId: string; customerId: string } | null>,
): Promise<Result<{ failedPublications: string[] }, MembershipError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("not_authenticated");
  const stripe = getStripe();
  try {
    const [wallet, card] = await Promise.all([
      getOrCreateWallet(identity),
      getCard(),
    ]);
    if (!card || card.customerId !== wallet.stripe_customer_id)
      return Err("not_found");
    const saved = await saveWalletCard(identity.id, card.pmId);

    const { data: memberships } = await supabaseServerClient
      .from("publication_memberships")
      .select("*")
      .eq("identity_id", identity.id)
      .not("stripe_subscription_id", "is", null)
      .not("stripe_account_id", "is", null);

    const failedPublications = new Set<string>();
    for (const m of memberships ?? []) {
      if (!m.stripe_subscription_id || !m.stripe_account_id) continue;
      // Stripe refuses payment changes on a subscription that has ended.
      if (m.status === "canceled" || m.status === "incomplete_expired")
        continue;
      try {
        const connectedCustomerId = await getOrCreateConnectedCustomer(
          identity,
          m.stripe_account_id,
        );
        const clonedPmId = await provisionCardOnAccount({
          walletPmId: saved.default_payment_method_id!,
          platformCustomerId: wallet.stripe_customer_id,
          connectedCustomerId,
          stripeAccount: m.stripe_account_id,
        });
        const sub = await stripe.subscriptions.update(
          m.stripe_subscription_id,
          { default_payment_method: clonedPmId },
          { stripeAccount: m.stripe_account_id },
        );
        await payFailedRenewal(sub, clonedPmId, m.stripe_account_id);
      } catch (e) {
        console.error("[memberships] card swap failed for", m.publication, e);
        failedPublications.add(m.publication);
      }
    }
    return Ok({ failedPublications: [...failedPublications] });
  } catch (e) {
    console.error("[memberships] updateWalletCard failed:", e);
    return Err("stripe_error");
  }
}

export type MyMembership = {
  id: string;
  publication: string;
  publicationName: string | null;
  publicationUrl: string;
  tierId: string;
  tierName: string | null;
  billing: TierBilling;
  // Per month for a subscription tier; the one-time amount otherwise.
  priceCents: number | null;
  annualPriceCents: number | null;
  cadence: string | null;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  // A scheduled downgrade that takes effect at currentPeriodEnd.
  pendingPlan: {
    tierName: string | null;
    cadence: string | null;
    priceCents: number | null;
  } | null;
};

const MY_MEMBERSHIP_SELECT = `id, publication, tier, cadence, status, current_period_end, cancel_at_period_end, pending_cadence, stripe_price_id,
  publications(uri, name, record),
  publication_membership_tiers!publication_memberships_tier_publication_fkey(id, name, billing, price_cents, annual_price_cents, stripe_price_id),
  pending_tier_row:publication_membership_tiers!publication_memberships_pending_tier_fkey(id, name, price_cents, annual_price_cents)`;

const myMembershipQuery = () =>
  supabaseServerClient
    .from("publication_memberships")
    .select(MY_MEMBERSHIP_SELECT);

type MyMembershipRow = NonNullable<
  Awaited<ReturnType<typeof myMembershipQuery>>["data"]
>[number];

function toMyMembership(row: MyMembershipRow): MyMembership {
  const pub = row.publications;
  const tier = row.publication_membership_tiers;
  const pending = row.pending_tier_row;
  // A one-time tier can be repriced after it's bought, so its current price
  // is only what this member paid while they still share a Stripe price.
  const paidAtCurrentPrice =
    row.cadence !== "once" ||
    !row.stripe_price_id ||
    row.stripe_price_id === tier?.stripe_price_id;
  return {
    id: row.id,
    publication: row.publication,
    publicationName: pub?.name ?? null,
    publicationUrl: pub ? getPublicationURL(pub) : "",
    tierId: row.tier,
    tierName: tier?.name ?? null,
    billing: row.cadence === "once" ? "one_time" : toTierBilling(tier?.billing),
    priceCents: paidAtCurrentPrice ? (tier?.price_cents ?? null) : null,
    annualPriceCents: tier?.annual_price_cents ?? null,
    cadence: row.cadence,
    status: row.status,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    pendingPlan: pending
      ? {
          tierName: pending.name,
          cadence: row.pending_cadence,
          priceCents:
            row.pending_cadence === "year"
              ? pending.annual_price_cents
              : pending.price_cents,
        }
      : null,
  };
}

export type MyMembershipsData = {
  memberships: MyMembership[];
  wallet: Pick<
    WalletRow,
    "card_brand" | "card_last4" | "card_exp_month" | "card_exp_year"
  > | null;
};

export async function getMyMembershipForPublication(
  publicationUri: string,
): Promise<MyMembership | null> {
  const identity = await getAuthIdentity();
  if (!identity) return null;

  const { data: row } = await myMembershipQuery()
    .eq("identity_id", identity.id)
    .eq("publication", publicationUri)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return row ? toMyMembership(row) : null;
}

export async function getMyMemberships(): Promise<MyMembershipsData | null> {
  const identity = await getAuthIdentity();
  if (!identity) return null;

  const [{ data: rows }, { data: wallet }] = await Promise.all([
    myMembershipQuery()
      .eq("identity_id", identity.id)
      .order("created_at", { ascending: false }),
    supabaseServerClient
      .from("stripe_wallets")
      .select("card_brand, card_last4, card_exp_month, card_exp_year")
      .eq("identity_id", identity.id)
      .maybeSingle(),
  ]);

  return {
    memberships: (rows ?? []).map(toMyMembership),
    wallet: wallet ?? null,
  };
}
