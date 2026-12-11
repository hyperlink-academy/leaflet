"use server";

import { getAuthIdentity } from "src/auth";
import { getStripe } from "stripe/client";
import { supabaseServerClient } from "supabase/serverClient";
import { PLATFORM_FEE_BPS } from "stripe/connect";
import {
  getOrCreateWallet,
  saveWalletCard,
  getOrCreateConnectedCustomer,
  provisionCardOnAccount,
  walletCheckoutSessionCard,
} from "stripe/wallet";
import {
  isActiveMembership,
  buildMembershipTiers,
  type MembershipCadence,
  type MembershipTiers,
} from "src/membership";
import { applyPaidOneTimeInvoice, chargeOneTimeInvoice } from "stripe/oneTime";
import { getReaderMembership, notifyNewMember } from "src/membership.server";
import { ensureSubscriberRecordsForMembership } from "src/subscriptions/membership";
import {
  sanitizeSubscriptionSource,
  type SubscriptionSource,
} from "src/subscriptionSource";
import { Ok, Err, type Result } from "src/result";
import {
  trackUserEvent,
  subscriptionSourceProperties,
} from "src/activeUserAnalytics";

type CheckoutSessionError = "not_authenticated" | "stripe_error";

export type MembershipJoinViewer = {
  loggedIn: boolean;
  hasEmail: boolean;
  isOwner: boolean;
  // The persisted active paid-membership row. The join UI combines this with
  // subscription state through resolvePublicationMembership; free membership
  // deliberately has no row here.
  paidMembership: {
    id: string;
    tierId: string;
    cadence: string | null;
    currentPeriodEnd: string | null;
  } | null;
};

// Viewer-scoped state for the paid join flow (JoinMembershipFlow), fetched
// client-side when the flow opens. Only ever returns the caller's own
// membership/wallet info.
export async function getMembershipJoinViewer(
  publicationUri: string,
): Promise<MembershipJoinViewer> {
  const identity = await getAuthIdentity();
  if (!identity)
    return {
      loggedIn: false,
      hasEmail: false,
      isOwner: false,
      paidMembership: null,
    };
  const [{ data: publication }, membership] = await Promise.all([
    supabaseServerClient
      .from("publications")
      .select("identity_did")
      .eq("uri", publicationUri)
      .maybeSingle(),
    getReaderMembership(publicationUri, identity.id),
  ]);
  return {
    loggedIn: true,
    hasEmail: !!identity.email,
    isOwner:
      !!identity.atp_did && identity.atp_did === publication?.identity_did,
    paidMembership:
      membership && isActiveMembership(membership)
        ? {
            id: membership.id,
            tierId: membership.tier,
            cadence: membership.cadence,
            currentPeriodEnd: membership.current_period_end,
          }
        : null,
  };
}

// The subscriber baseline lives on settings; only billable plans are tier rows.
export async function getMembershipTiers(
  publicationUri: string,
): Promise<MembershipTiers | null> {
  const { data } = await supabaseServerClient
    .from("publications")
    .select(
      `publication_membership_settings(enabled, subscriber_tier_name, subscriber_tier_description),
       publication_membership_tiers(id, name, description, billing, price_cents, annual_price_cents, active, sort_order)`,
    )
    .eq("uri", publicationUri)
    .maybeSingle();
  const settings = data?.publication_membership_settings;
  if (!settings?.enabled) return null;
  return buildMembershipTiers(
    settings,
    data?.publication_membership_tiers ?? [],
  );
}

// Called on return from the hosted setup page (the pre-embedded-form flow;
// kept so sessions that were in flight when it shipped still complete): attach
// the collected card to the
// wallet and make it the default. Verifies the session's customer is the caller's
// own wallet customer (the session id comes from a client-controlled URL).
export async function saveWalletCardFromSession(
  sessionId: string,
): Promise<Result<null, CheckoutSessionError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("not_authenticated");
  try {
    const [wallet, card] = await Promise.all([
      getOrCreateWallet(identity),
      walletCheckoutSessionCard(sessionId),
    ]);
    if (!card || card.customerId !== wallet.stripe_customer_id)
      return Err("stripe_error");
    await saveWalletCard(identity.id, card.pmId);
    return Ok(null);
  } catch (e) {
    console.error("[joinMembership] save card from session failed:", e);
    return Err("stripe_error");
  }
}

type SubscribeError =
  | "not_authenticated"
  | "email_required"
  | "memberships_not_enabled"
  | "tier_not_found"
  | "no_connected_account"
  | "already_member"
  | "own_publication"
  | "no_card"
  | "stripe_error";

export type SubscribeToTierResult = {
  // "active" when the saved card charged off-session (the common case).
  // "requires_action" when the bank demanded authentication or the charge was
  // declined — the reader is sent to hostedInvoiceUrl (a Stripe-hosted page) to
  // authenticate or fix the payment; the Stripe Connect webhook then activates.
  status: string;
  hostedInvoiceUrl: string | null;
};

export async function subscribeToTier(args: {
  publicationUri: string;
  tierId: string;
  // Ignored for one-time tiers, which always resolve to "once".
  cadence: MembershipCadence;
  // Analytics: where the join flow was opened from.
  source?: SubscriptionSource;
}): Promise<Result<SubscribeToTierResult, SubscribeError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("not_authenticated");
  if (!identity.email) return Err("email_required");

  const [{ data: publication }, { data: tier }] = await Promise.all([
    supabaseServerClient
      .from("publications")
      .select("uri, identity_did, publication_membership_settings(enabled)")
      .eq("uri", args.publicationUri)
      .maybeSingle(),
    supabaseServerClient
      .from("publication_membership_tiers")
      .select("*")
      .eq("id", args.tierId)
      .eq("publication", args.publicationUri)
      .eq("active", true)
      .maybeSingle(),
  ]);

  if (!publication?.publication_membership_settings?.enabled)
    return Err("memberships_not_enabled");
  if (identity.atp_did && identity.atp_did === publication.identity_did)
    return Err("own_publication");
  if (!tier) return Err("tier_not_found");

  const oneTime = tier.billing === "one_time";
  const cadence: MembershipCadence = oneTime
    ? "once"
    : args.cadence === "year"
      ? "year"
      : "month";
  const priceId =
    cadence === "year" ? tier.stripe_price_annual_id : tier.stripe_price_id;
  if (!priceId) return Err("tier_not_found");

  // The subscription is a direct charge on the publisher's connected account.
  const { data: owner } = await supabaseServerClient
    .from("identities")
    .select("stripe_connected_accounts(stripe_account_id, charges_enabled)")
    .eq("atp_did", publication.identity_did)
    .maybeSingle();
  const connectedAccount = owner?.stripe_connected_accounts;
  if (!connectedAccount?.charges_enabled) return Err("no_connected_account");
  const stripeAccount = connectedAccount.stripe_account_id;

  const existing = await getReaderMembership(args.publicationUri, identity.id);
  if (isActiveMembership(existing ?? null)) return Err("already_member");

  const stripe = getStripe();
  try {
    const wallet = await getOrCreateWallet(identity);
    const walletPmId = wallet.default_payment_method_id;
    if (!walletPmId) return Err("no_card");

    // Retire any lingering non-active subscription for this reader+publication
    // (e.g. an abandoned authentication step) before creating a fresh one.
    if (
      existing?.stripe_subscription_id &&
      existing.stripe_account_id &&
      !isActiveMembership(existing)
    ) {
      // The row can look lapsed just because a renewal webhook was missed;
      // only Stripe knows whether the subscription is still billing, and
      // canceling a live one here would kill a paid-up membership with no
      // refund.
      const liveSub = await stripe.subscriptions
        .retrieve(existing.stripe_subscription_id, {
          stripeAccount: existing.stripe_account_id,
        })
        .catch((e) => {
          if ((e as { code?: string })?.code === "resource_missing")
            return null;
          throw e;
        });
      if (
        liveSub &&
        (liveSub.status === "active" || liveSub.status === "trialing")
      ) {
        const livePeriodEnd = liveSub.items.data[0]?.current_period_end ?? 0;
        const { error } = await supabaseServerClient
          .from("publication_memberships")
          .update({
            status: liveSub.status,
            current_period_end: livePeriodEnd
              ? new Date(livePeriodEnd * 1000).toISOString()
              : null,
            cancel_at_period_end: liveSub.cancel_at_period_end ?? false,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existing.id);
        if (error)
          console.error(
            "[joinMembership] membership refresh from stripe failed:",
            error,
          );
        return Err("already_member");
      }
      if (liveSub) {
        await stripe.subscriptions
          .cancel(existing.stripe_subscription_id, undefined, {
            stripeAccount: existing.stripe_account_id,
          })
          .catch(() => {});
      }
    }

    // An abandoned one-time attempt leaves an open invoice whose hosted page
    // could still be paid; void it so a retry can't end up charging twice.
    // The reader may also have just paid it there, ahead of the webhook: that
    // payment is the join, and charging again would bill them twice.
    if (existing?.stripe_invoice_id && !isActiveMembership(existing)) {
      const priorAccount = existing.stripe_account_id ?? stripeAccount;
      const prior = await stripe.invoices
        .retrieve(existing.stripe_invoice_id, { stripeAccount: priorAccount })
        .catch((e) => {
          if ((e as { code?: string })?.code === "resource_missing")
            return null;
          throw e;
        });
      if (prior?.status === "paid") {
        const applied = await applyPaidOneTimeInvoice(prior, priorAccount, {
          source: sanitizeSubscriptionSource(args.source),
        });
        if (!applied) return Err("stripe_error");
        if (applied.activated)
          trackUserEvent(identity, "join_membership", {
            publication: args.publicationUri,
            tier: prior.metadata?.tier_id ?? tier.id,
            cadence: "once",
            ...subscriptionSourceProperties(
              sanitizeSubscriptionSource(args.source),
            ),
          });
        return Ok({ status: "active", hostedInvoiceUrl: null });
      }
      if (prior?.status === "open")
        await stripe.invoices.voidInvoice(prior.id!, undefined, {
          stripeAccount: priorAccount,
        });
    }

    const connectedCustomerId = await getOrCreateConnectedCustomer(
      identity,
      stripeAccount,
    );
    const clonedPmId = await provisionCardOnAccount({
      walletPmId,
      platformCustomerId: wallet.stripe_customer_id,
      connectedCustomerId,
      stripeAccount,
    });

    if (oneTime) {
      const source = sanitizeSubscriptionSource(args.source);
      const invoice = await chargeOneTimeInvoice({
        stripeAccount,
        customerId: connectedCustomerId,
        paymentMethodId: clonedPmId,
        priceId,
        priceCents: tier.price_cents,
        metadata: {
          publication: args.publicationUri,
          tier_id: tier.id,
          identity_id: identity.id,
        },
        idempotencyKey: `membership-once-${identity.id}-${args.publicationUri}-${tier.id}-${existing?.stripe_invoice_id ?? existing?.stripe_subscription_id ?? "new"}`,
      });
      if (invoice.status === "paid") {
        const applied = await applyPaidOneTimeInvoice(invoice, stripeAccount, {
          source,
        });
        // Not activated here means the invoice webhook got there first and
        // already tracked the join.
        if (applied?.activated)
          trackUserEvent(identity, "join_membership", {
            publication: args.publicationUri,
            tier: tier.id,
            cadence,
            ...subscriptionSourceProperties(source),
          });
        return Ok({ status: "active", hostedInvoiceUrl: null });
      }
      // Tracked so the invoice webhook can find the row once the reader
      // finishes on the hosted page.
      const { error } = await supabaseServerClient
        .from("publication_memberships")
        .upsert(
          {
            publication: args.publicationUri,
            identity_id: identity.id,
            tier: tier.id,
            cadence,
            stripe_account_id: stripeAccount,
            stripe_customer_id: connectedCustomerId,
            stripe_invoice_id: invoice.id,
            stripe_subscription_id: null,
            stripe_price_id: priceId,
            status: "incomplete",
            current_period_end: null,
            cancel_at_period_end: false,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "publication,identity_id" },
        );
      if (error) {
        console.error("[joinMembership] one-time row upsert failed:", error);
        return Err("stripe_error");
      }
      return Ok({
        status: "requires_action",
        hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
      });
    }

    // Default payment behavior finalizes and charges the first invoice inline.
    // With a saved off-session card the charge is merchant-initiated: it either
    // succeeds (status active) or leaves the subscription incomplete with an open
    // invoice the reader can complete on Stripe's hosted invoice page.
    const subscription = await stripe.subscriptions.create(
      {
        customer: connectedCustomerId,
        items: [{ price: priceId }],
        application_fee_percent: PLATFORM_FEE_BPS / 100,
        default_payment_method: clonedPmId,
        payment_settings: { save_default_payment_method: "off" },
        metadata: {
          kind: "publication_membership",
          publication: args.publicationUri,
          tier_id: tier.id,
          identity_id: identity.id,
          cadence,
        },
        expand: ["latest_invoice"],
      },
      {
        stripeAccount,
        // Dedups double-submits of the same attempt. Includes the prior
        // subscription id so a retry after an abandoned attempt (which cancels
        // that prior sub above) produces a genuinely new subscription rather than
        // Stripe replaying the stale, now-canceled one.
        idempotencyKey: `membership-sub-${identity.id}-${args.publicationUri}-${args.tierId}-${cadence}-${existing?.stripe_subscription_id ?? "new"}`,
      },
    );

    const item = subscription.items.data[0];
    const periodEnd = item?.current_period_end ?? 0;
    const invoice =
      typeof subscription.latest_invoice === "object"
        ? subscription.latest_invoice
        : null;

    const { data: membershipRow, error } = await supabaseServerClient
      .from("publication_memberships")
      .upsert(
        {
          publication: args.publicationUri,
          identity_id: identity.id,
          tier: tier.id,
          cadence,
          stripe_account_id: stripeAccount,
          stripe_customer_id: connectedCustomerId,
          stripe_subscription_id: subscription.id,
          stripe_invoice_id: null,
          stripe_price_id: priceId,
          status: subscription.status,
          current_period_end: periodEnd
            ? new Date(periodEnd * 1000).toISOString()
            : null,
          cancel_at_period_end: subscription.cancel_at_period_end ?? false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "publication,identity_id" },
      )
      .select("id")
      .single();
    if (error || !membershipRow) {
      console.error("[joinMembership] membership upsert failed:", error);
      return Err("stripe_error");
    }

    // The webhook only notifies on an inactive→active transition, and this
    // row is already active by the time its events arrive — so the inline
    // join is what notifies the publisher (notifyNewMember dedupes against
    // the webhook's reconciliation path). A notification failure shouldn't
    // fail a join that already billed.
    if (
      subscription.status === "active" ||
      subscription.status === "trialing"
    ) {
      try {
        await notifyNewMember(args.publicationUri, membershipRow.id);
      } catch (e) {
        console.error("[joinMembership] new member notification failed:", e);
      }
      // Awaited (not after()) so the client's identity refetch on success
      // sees the new rows.
      await ensureSubscriberRecordsForMembership(
        args.publicationUri,
        { id: identity.id, email: identity.email, atp_did: identity.atp_did },
        sanitizeSubscriptionSource(args.source),
      );
      trackUserEvent(identity, "join_membership", {
        publication: args.publicationUri,
        tier: tier.id,
        cadence,
        ...subscriptionSourceProperties(
          sanitizeSubscriptionSource(args.source),
        ),
      });
    }

    // Concurrent joins (different tier/cadence, so different idempotency keys)
    // can each create a live subscription while only one row survives the
    // upsert. Cancel any older live subscription for this reader+publication so
    // exactly one keeps billing; ties break by id so racing requests can't
    // cancel each other. The Stripe Connect webhook reconciles the row if the
    // survivor isn't the one it points at.
    try {
      const siblings = await stripe.subscriptions.list(
        { customer: connectedCustomerId, status: "all", limit: 100 },
        { stripeAccount },
      );
      for (const other of siblings.data) {
        if (other.id === subscription.id) continue;
        if (other.metadata?.kind !== "publication_membership") continue;
        if (other.metadata?.publication !== args.publicationUri) continue;
        if (
          other.status === "canceled" ||
          other.status === "incomplete_expired"
        )
          continue;
        if (
          other.created > subscription.created ||
          (other.created === subscription.created && other.id > subscription.id)
        )
          continue;
        await stripe.subscriptions
          .cancel(other.id, undefined, { stripeAccount })
          .catch((e) =>
            console.error(
              `[joinMembership] failed to cancel duplicate subscription ${other.id}:`,
              e,
            ),
          );
      }
    } catch (e) {
      console.error("[joinMembership] duplicate subscription sweep failed:", e);
    }

    if (subscription.status === "active" || subscription.status === "trialing")
      return Ok({ status: "active", hostedInvoiceUrl: null });

    return Ok({
      status: "requires_action",
      hostedInvoiceUrl: invoice?.hosted_invoice_url ?? null,
    });
  } catch (e) {
    console.error("[joinMembership] subscribe failed:", e);
    return Err("stripe_error");
  }
}
