import type Stripe from "stripe";
import { getStripe } from "stripe/client";

// Changing a subscription's card doesn't make Stripe retry the renewal that
// failed on the old one, so a past-due membership stays locked until the next
// scheduled retry. Pays that renewal and returns the subscription's resulting
// state, still `past_due` if the new card was declined too.
//
// Only the latest invoice is paid: it alone decides whether the subscription is
// past due. A membership set to cancel is left alone rather than billed again.
export async function payPastDueRenewal(
  subscription: Stripe.Subscription,
  paymentMethodId: string,
  stripeAccount: string,
): Promise<Stripe.Subscription> {
  if (subscription.status !== "past_due" || subscription.cancel_at_period_end)
    return subscription;
  const stripe = getStripe();
  const opts = { stripeAccount };
  const latest = subscription.latest_invoice;
  const invoiceId = typeof latest === "string" ? latest : latest?.id;
  if (invoiceId) {
    try {
      await stripe.invoices.pay(
        invoiceId,
        { payment_method: paymentMethodId, off_session: true },
        opts,
      );
    } catch (e) {
      // Also thrown when a scheduled retry paid it first, so the re-fetched
      // status decides the outcome.
      console.error("[memberships] past-due renewal payment failed:", e);
    }
  }
  return stripe.subscriptions.retrieve(subscription.id, opts);
}
