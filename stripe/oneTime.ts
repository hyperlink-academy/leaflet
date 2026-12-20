import type Stripe from "stripe";
import { getStripe } from "stripe/client";
import { PLATFORM_FEE_BPS, isPublicationOwnerAccount } from "stripe/connect";
import { releaseSchedule } from "stripe/schedules";
import { supabaseServerClient } from "supabase/serverClient";
import { isActiveMembership } from "src/membership";
import { notifyNewMember } from "src/membership.server";
import { ensureSubscriberRecordsForMembership } from "src/subscriptions/membership";
import type { SubscriptionSource } from "src/subscriptionSource";

export const ONE_TIME_INVOICE_KIND = "publication_one_time";

export type OneTimeInvoiceMetadata = {
  publication: string;
  tier_id: string;
  identity_id: string;
  // The subscription or invoice id the reader's membership row tracked when
  // they chose to switch. Paying this invoice retires it.
  replaces?: string;
};

// One-time tiers are charged as a one-off Invoice on the publisher's connected
// account rather than a bare PaymentIntent: when the saved card needs
// authentication or is declined, the open invoice's hosted page is the same
// recovery path recurring joins use, and the payment arrives as the same
// invoice.payment_succeeded event.
export async function chargeOneTimeInvoice(args: {
  stripeAccount: string;
  customerId: string;
  paymentMethodId: string;
  priceId: string;
  priceCents: number;
  metadata: OneTimeInvoiceMetadata;
  idempotencyKey: string;
}): Promise<Stripe.Invoice> {
  const stripe = getStripe();
  const opts = { stripeAccount: args.stripeAccount };
  const created = await stripe.invoices.create(
    {
      customer: args.customerId,
      collection_method: "charge_automatically",
      auto_advance: false,
      default_payment_method: args.paymentMethodId,
      application_fee_amount: Math.round(
        (args.priceCents * PLATFORM_FEE_BPS) / 10_000,
      ),
      pending_invoice_items_behavior: "exclude",
      metadata: { kind: ONE_TIME_INVOICE_KIND, ...args.metadata },
    },
    { ...opts, idempotencyKey: `${args.idempotencyKey}-invoice` },
  );
  await stripe.invoiceItems.create(
    {
      customer: args.customerId,
      invoice: created.id!,
      pricing: { price: args.priceId },
    },
    { ...opts, idempotencyKey: `${args.idempotencyKey}-item` },
  );

  // An idempotent replay returns the invoice as it was first created, so
  // advance from its current state rather than the create response's.
  let invoice = await stripe.invoices.retrieve(created.id!, opts);
  if (invoice.status === "draft")
    invoice = await stripe.invoices.finalizeInvoice(
      invoice.id!,
      { auto_advance: false },
      opts,
    );
  if (invoice.status === "open") {
    try {
      invoice = await stripe.invoices.pay(
        invoice.id!,
        { off_session: true },
        opts,
      );
    } catch {
      // Declined or needs authentication: the invoice stays open and its
      // hosted page takes over.
      invoice = await stripe.invoices.retrieve(invoice.id!, opts);
    }
  }
  return invoice;
}

export function isOneTimeInvoice(invoice: Stripe.Invoice): boolean {
  return invoice.metadata?.kind === ONE_TIME_INVOICE_KIND;
}

// Grant the membership a paid one-time invoice bought. Called inline when the
// charge succeeds and again from the invoice.payment_succeeded webhook; both
// are idempotent. Returns null when the invoice shouldn't (or no longer can)
// change the reader's membership.
export async function applyPaidOneTimeInvoice(
  invoice: Stripe.Invoice,
  stripeAccount: string,
  // Present when the reader's own join applies it (the consent moment for
  // re-subscribing an opted-out email); absent for webhook replays.
  join?: { source: SubscriptionSource | null },
): Promise<{ membershipId: string; activated: boolean } | null> {
  if (!isOneTimeInvoice(invoice) || invoice.status !== "paid") return null;
  const { publication, tier_id, identity_id, replaces } =
    invoice.metadata as OneTimeInvoiceMetadata;
  if (!publication || !tier_id || !identity_id) {
    console.error(
      `[one-time] invoice ${invoice.id} has incomplete metadata; cannot apply`,
    );
    return null;
  }
  if (!(await isPublicationOwnerAccount(publication, stripeAccount))) {
    console.error(
      `[one-time] invoice ${invoice.id} on ${stripeAccount} claims publication ${publication}, which that account doesn't own; ignoring`,
    );
    return null;
  }

  const { data: row, error: readError } = await supabaseServerClient
    .from("publication_memberships")
    .select(
      "id, status, current_period_end, stripe_invoice_id, stripe_subscription_id",
    )
    .eq("publication", publication)
    .eq("identity_id", identity_id)
    .maybeSingle();
  if (readError) throw readError;

  const wasActive = isActiveMembership(row);
  if (row?.stripe_invoice_id === invoice.id && wasActive) {
    // The webhook can apply the invoice before the reader's own request does;
    // their consent to be re-subscribed still has to land.
    if (join) await mirrorSubscriberRecords(publication, identity_id, join);
    return { membershipId: row.id, activated: false };
  }

  // The reader left the membership this invoice bought; a redelivered payment
  // event must not bring it back.
  if (row?.stripe_invoice_id === invoice.id && row.status === "canceled")
    return null;

  // A live membership is only replaced by the switch it was paid for; any
  // other paid invoice for an already-active reader (e.g. a stale hosted
  // invoice settled after they moved on) needs a human to refund.
  const isSwitch =
    !!row &&
    !!replaces &&
    (row.stripe_subscription_id === replaces ||
      row.stripe_invoice_id === replaces);
  if (wasActive && !isSwitch) {
    console.error(
      `[one-time] paid invoice ${invoice.id} (${publication}, identity ${identity_id}) doesn't match the reader's live membership ${row?.id}; needs manual refund`,
    );
    return null;
  }

  // Retire the subscription being switched away from before the row stops
  // tracking it, so a failure here leaves it findable (the webhook retries)
  // instead of billing with no record. The rest of its period isn't refunded.
  if (isSwitch && row.stripe_subscription_id) {
    const stripe = getStripe();
    const opts = { stripeAccount };
    const sub = await stripe.subscriptions
      .retrieve(row.stripe_subscription_id, opts)
      .catch((e) => {
        if ((e as { code?: string })?.code === "resource_missing") return null;
        throw e;
      });
    if (
      sub &&
      sub.status !== "canceled" &&
      sub.status !== "incomplete_expired"
    ) {
      await releaseSchedule(sub, opts);
      await stripe.subscriptions.cancel(
        sub.id,
        { prorate: false, invoice_now: false },
        opts,
      );
    }
  }

  const priceId = invoice.lines?.data[0]?.pricing?.price_details?.price ?? null;
  const { data: written, error: writeError } = await supabaseServerClient
    .from("publication_memberships")
    .upsert(
      {
        publication,
        identity_id,
        tier: tier_id,
        cadence: "once",
        stripe_account_id: stripeAccount,
        stripe_customer_id:
          typeof invoice.customer === "string"
            ? invoice.customer
            : invoice.customer?.id ?? null,
        stripe_invoice_id: invoice.id,
        stripe_subscription_id: null,
        stripe_price_id: typeof priceId === "string" ? priceId : null,
        status: "active",
        current_period_end: null,
        cancel_at_period_end: false,
        pending_tier: null,
        pending_cadence: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "publication,identity_id" },
    )
    .select("id")
    .single();
  if (writeError) throw writeError;

  if (!wasActive) {
    // The reader is charged and active by now; a failed notification must not
    // surface as a failed purchase.
    try {
      await notifyNewMember(publication, written.id);
    } catch (e) {
      console.error("[one-time] new member notification failed:", e);
    }
    await mirrorSubscriberRecords(publication, identity_id, join);
  }
  return { membershipId: written.id, activated: !wasActive };
}

async function mirrorSubscriberRecords(
  publication: string,
  identityId: string,
  join: { source: SubscriptionSource | null } | undefined,
) {
  const { data: identity } = await supabaseServerClient
    .from("identities")
    .select("id, email, atp_did")
    .eq("id", identityId)
    .maybeSingle();
  if (!identity) return;
  await ensureSubscriberRecordsForMembership(
    publication,
    identity,
    join?.source ?? null,
    join ? undefined : { respectUnsubscribed: true },
  );
}

// Abandoned payment attempts for a reader's membership of one publication: open
// one-time invoices and incomplete subscriptions whose hosted page could still
// be paid after the reader has moved on. Retires them all and returns their
// ids, newest first.
export async function retirePendingMembershipCharges(args: {
  stripeAccount: string;
  customerId: string;
  publication: string;
}): Promise<string[]> {
  const stripe = getStripe();
  const opts = { stripeAccount: args.stripeAccount };
  const [invoices, subscriptions] = await Promise.all([
    stripe.invoices.list(
      { customer: args.customerId, status: "open", limit: 100 },
      opts,
    ),
    stripe.subscriptions.list(
      { customer: args.customerId, status: "incomplete", limit: 100 },
      opts,
    ),
  ]);
  const staleInvoices = invoices.data.filter(
    (i) => isOneTimeInvoice(i) && i.metadata?.publication === args.publication,
  );
  const staleSubscriptions = subscriptions.data.filter(
    (s) =>
      s.metadata?.kind === "publication_membership" &&
      s.metadata?.publication === args.publication,
  );
  // Not swallowed: one that can't be retired may have just been paid, and
  // charging again on top of it would bill the reader twice.
  for (const i of staleInvoices)
    await stripe.invoices.voidInvoice(i.id!, undefined, opts);
  for (const s of staleSubscriptions)
    await stripe.subscriptions.cancel(s.id, undefined, opts);
  return [...staleInvoices, ...staleSubscriptions]
    .sort((a, b) => b.created - a.created)
    .map((x) => x.id!);
}
