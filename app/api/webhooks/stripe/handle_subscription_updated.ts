import { getStripe } from "stripe/client";
import { supabaseServerClient } from "supabase/serverClient";
import { recordProSubscription } from "src/proSubscription.server";

// Membership subscriptions live on publishers' connected accounts and are
// handled by the Stripe Connect webhook, never here (this endpoint only sees
// the platform account's own Leaflet Pro subscriptions).
export async function handleSubscriptionUpdated(subscriptionId: string) {
  const sub = await getStripe().subscriptions.retrieve(subscriptionId);
  const customerId = sub.customer as string;

  const { data: existingSub, error } = await supabaseServerClient
    .from("user_subscriptions")
    .select("identity_id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();
  if (error) throw error;

  const identityId = existingSub?.identity_id ?? sub.metadata.identity_id;
  if (!identityId) {
    console.warn(
      `No subscription record for customer ${customerId} and no identity_id in metadata`,
    );
    return;
  }

  await recordProSubscription(sub, identityId);
}
