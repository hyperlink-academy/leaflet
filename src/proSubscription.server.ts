import type Stripe from "stripe";
import { getStripe } from "stripe/client";
import { PRODUCT_DEFINITION, parseEntitlements } from "stripe/products";
import { supabaseServerClient } from "supabase/serverClient";

const PAID_STATUSES: Stripe.Subscription.Status[] = ["active", "trialing"];

// Statuses Stripe can still bill, or resume billing, against.
const BILLABLE_STATUSES: Stripe.Subscription.Status[] = [
  ...PAID_STATUSES,
  "past_due",
  "unpaid",
  "paused",
];

const DAY = 24 * 60 * 60;
export const PRO_GRACE_SECONDS = 7 * DAY;

// Stripe moves a subscription into its new period before the renewal charge
// settles, so the period end alone doesn't mean the period was paid for.
async function paidThrough(sub: Stripe.Subscription): Promise<number> {
  const item = sub.items.data[0];
  if (!item) return 0;
  const invoice =
    typeof sub.latest_invoice === "string"
      ? await getStripe().invoices.retrieve(sub.latest_invoice)
      : sub.latest_invoice;
  // Only the invoice that opened this period decides whether it's paid; a later
  // one is a mid-period adjustment.
  const opensPeriod =
    !!invoice && Math.abs(invoice.created - item.current_period_start) < DAY;
  return opensPeriod && invoice.status !== "paid"
    ? item.current_period_start
    : item.current_period_end;
}

export async function hasBillableProSubscription(
  customerId: string,
): Promise<boolean> {
  const subs = await getStripe().subscriptions.list({
    customer: customerId,
    limit: 100,
  });
  return subs.data.some((s) => BILLABLE_STATUSES.includes(s.status));
}

async function retrieveSubscription(id: string) {
  return getStripe()
    .subscriptions.retrieve(id)
    .catch((e) => {
      if ((e as { code?: string })?.code === "resource_missing") return null;
      throw e;
    });
}

// An identity has one user_subscriptions row, so recording a second
// subscription drops the first one from view while Stripe keeps billing it.
async function keepsTrackedSubscription(
  trackedId: string,
  incoming: Stripe.Subscription,
  identityId: string,
): Promise<boolean> {
  // A stale event for an old subscription, or a checkout that isn't paid yet.
  if (!PAID_STATUSES.includes(incoming.status)) return true;

  // The row's own status can lag behind a missed webhook, and ignoring a paid
  // subscription on its word would leave the reader without Pro.
  const tracked = await retrieveSubscription(trackedId);
  if (!tracked || !BILLABLE_STATUSES.includes(tracked.status)) return false;
  if (tracked.cancel_at_period_end) return false;

  console.error(
    `[pro] identity ${identityId} has two billable subscriptions, ${trackedId} and ${incoming.id}; one needs manual cancellation and refund`,
  );
  return PAID_STATUSES.includes(tracked.status);
}

// Writes a Leaflet Pro subscription and the entitlements it pays for. Shared by
// the Stripe webhooks and the checkout success redirect; idempotent.
export async function recordProSubscription(
  sub: Stripe.Subscription,
  identityId: string,
): Promise<void> {
  const { data: row, error: readError } = await supabaseServerClient
    .from("user_subscriptions")
    .select("stripe_subscription_id")
    .eq("identity_id", identityId)
    .maybeSingle();
  if (readError) throw readError;

  const trackedId = row?.stripe_subscription_id;
  if (
    trackedId &&
    trackedId !== sub.id &&
    (await keepsTrackedSubscription(trackedId, sub, identityId))
  )
    return;

  const item = sub.items.data[0];
  const periodEnd = new Date(
    (item?.current_period_end ?? 0) * 1000,
  ).toISOString();
  const now = new Date().toISOString();

  const { error: writeError } = await supabaseServerClient
    .from("user_subscriptions")
    .upsert(
      {
        identity_id: identityId,
        stripe_customer_id:
          typeof sub.customer === "string" ? sub.customer : sub.customer.id,
        stripe_subscription_id: sub.id,
        plan: item?.price.lookup_key ?? null,
        status: sub.cancel_at_period_end ? "canceling" : sub.status,
        current_period_end: periodEnd,
        updated_at: now,
      },
      { onConflict: "identity_id" },
    );
  // Redelivery can't bring a deleted identity back, so don't make Stripe retry.
  if (writeError?.code === "23503") {
    console.error(
      `[pro] subscription ${sub.id} references missing identity ${identityId}; billing with no owner, needs manual cancellation`,
    );
    return;
  }
  if (writeError) throw writeError;

  // past_due is a failed renewal, which keeps Pro for the grace period. Other
  // unpaid statuses grant nothing; an earlier grant runs out at its expires_at.
  if (!PAID_STATUSES.includes(sub.status) && sub.status !== "past_due") return;

  const paidUntil = await paidThrough(sub);
  // Nothing is due after the end of a paid period the reader has cancelled.
  const grace =
    sub.cancel_at_period_end && paidUntil === item?.current_period_end
      ? 0
      : PRO_GRACE_SECONDS;
  const expiresAt = new Date((paidUntil + grace) * 1000).toISOString();

  const { error: entitlementError } = await supabaseServerClient
    .from("user_entitlements")
    .upsert(
      Object.keys(parseEntitlements(PRODUCT_DEFINITION.metadata)).map(
        (key) => ({
          identity_id: identityId,
          entitlement_key: key,
          granted_at: now,
          expires_at: expiresAt,
          source: `stripe:${sub.id}`,
        }),
      ),
      { onConflict: "identity_id,entitlement_key" },
    );
  if (entitlementError) throw entitlementError;
}
