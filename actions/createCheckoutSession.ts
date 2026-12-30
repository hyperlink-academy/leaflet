"use server";

import { getAuthIdentity } from "src/auth";
import { getStripe } from "stripe/client";
import { supabaseServerClient } from "supabase/serverClient";
import { getPriceId } from "stripe/products";
import { hasBillableProSubscription } from "src/proSubscription.server";
import { Ok, Err, type Result } from "src/result";

export async function createCheckoutSession(
  cadence: "month" | "year",
  returnUrl?: string,
  coupon?: string,
): Promise<Result<{ url: string }, string>> {
  const identity = await getAuthIdentity();
  if (!identity) {
    return Err("Not authenticated");
  }

  const priceId = await getPriceId(cadence);
  if (!priceId) {
    return Err("No Stripe price found. Run the sync script first.");
  }

  // Check for existing Stripe customer
  let customerId: string | undefined;
  const { data: existingSub, error } = await supabaseServerClient
    .from("user_subscriptions")
    .select("stripe_customer_id")
    .eq("identity_id", identity.id)
    .maybeSingle();
  if (error) {
    console.error("[checkout] subscription read failed:", error);
    return Err(
      "We couldn't check your current subscription. Please try again.",
    );
  }

  if (existingSub?.stripe_customer_id) {
    customerId = existingSub.stripe_customer_id;
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://leaflet.pub";

  const successUrl = new URL("/api/checkout/success", appUrl);
  if (returnUrl) {
    successUrl.searchParams.set("return", returnUrl);
  }

  // Stripe requires an absolute URL; returnUrl is a relative path like "/home".
  const cancelUrl = returnUrl ? new URL(returnUrl, appUrl).toString() : appUrl;

  // Someone already subscribed manages that subscription (or fixes its failed
  // payment) in the billing portal; checking out again would bill them twice.
  if (customerId && (await hasBillableProSubscription(customerId))) {
    const portal = await getStripe().billingPortal.sessions.create({
      customer: customerId,
      return_url: cancelUrl,
    });
    return Ok({ url: portal.url });
  }

  // Stripe only fills in the placeholder when its braces are literal, which
  // searchParams would percent-encode.
  const successUrlTemplate = `${successUrl}${successUrl.search ? "&" : "?"}session_id={CHECKOUT_SESSION_ID}`;

  const session = await getStripe().checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    client_reference_id: identity.id,
    ...(customerId
      ? { customer: customerId }
      : { customer_email: identity.email || undefined }),
    subscription_data: { metadata: { identity_id: identity.id } },
    // Stripe rejects discounts and allow_promotion_codes together: a
    // preset coupon takes the discount slot, otherwise let users enter a code.
    ...(coupon
      ? { discounts: [{ coupon }] }
      : { allow_promotion_codes: true }),
    success_url: successUrlTemplate,
    cancel_url: cancelUrl,
  });

  if (!session.url) {
    return Err("Failed to create checkout session");
  }

  return Ok({ url: session.url });
}
