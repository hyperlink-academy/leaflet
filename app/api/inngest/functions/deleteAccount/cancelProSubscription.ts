import { getStripe } from "stripe/client";

// Its user_subscriptions row cascades away with the identity, so a
// subscription left running would keep billing an account that's gone.
export async function cancelProSubscription(subscriptionId: string) {
  let stripe = getStripe();
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (e) {
    // Cancelling one that has already ended throws, but that's the state we
    // want; fail only if it's still live or we can't tell.
    let sub = await stripe.subscriptions
      .retrieve(subscriptionId)
      .catch((err) =>
        (err as { code?: string })?.code === "resource_missing"
          ? null
          : undefined,
      );
    if (
      sub !== null &&
      sub?.status !== "canceled" &&
      sub?.status !== "incomplete_expired"
    )
      throw e;
  }
}
