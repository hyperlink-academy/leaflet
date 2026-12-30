import { getStripe } from "stripe/client";
import { trackUserEvent } from "src/activeUserAnalytics";
import { recordProSubscription } from "src/proSubscription.server";

export async function handleCheckoutCompleted(sessionId: string) {
  const s = await getStripe().checkout.sessions.retrieve(sessionId, {
    expand: ["subscription"],
  });
  // Setup-mode sessions (membership wallet card collection) also complete on
  // the platform account; only Leaflet Pro subscription checkouts carry a
  // client_reference_id and are provisioned here.
  if (s.mode !== "subscription") return;
  const sub = typeof s.subscription === "object" ? s.subscription : null;
  const identityId = s.client_reference_id;

  if (!identityId || !sub) {
    throw new Error("Missing client_reference_id or subscription");
  }

  trackUserEvent({ id: identityId }, "pro_upgrade", {
    plan: sub.items.data[0]?.price.lookup_key ?? "",
  });
  await recordProSubscription(sub, identityId);
}
