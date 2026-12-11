"use server";

import { getAuthIdentity } from "src/auth";
import { supabaseServerClient } from "supabase/serverClient";
import { revalidatePublicationSettingsPaths } from "src/utils/revalidatePublication";
import { getStripe } from "stripe/client";
import { releasePendingDowngradesToTier } from "stripe/schedules";
import { Ok, Err, type Result } from "src/result";
import { tierDescriptionPlainText } from "src/utils/tierDescriptionDoc";
import { LIVE_MEMBERSHIP_STATUSES, type TierBilling } from "src/membership";

type ToggleError =
  | "unauthorized"
  | "no_connected_account"
  | "unsupported"
  | "database_error";
type TierError =
  | "unauthorized"
  | "invalid_tier"
  | "tier_not_found"
  | "tier_has_members"
  | "no_connected_account"
  | "database_error"
  | "stripe_error";

async function assertPublicationOwner(publicationUri: string) {
  const [identity, { data: publication }] = await Promise.all([
    getAuthIdentity(),
    supabaseServerClient
      .from("publications")
      .select("identity_did")
      .eq("uri", publicationUri)
      .single(),
  ]);
  if (!identity || !identity.atp_did) return null;
  if (!publication || publication.identity_did !== identity.atp_did)
    return null;
  return identity;
}

export async function enableMemberships(
  publicationUri: string,
): Promise<Result<null, ToggleError>> {
  const identity = await assertPublicationOwner(publicationUri);
  if (!identity) return Err("unauthorized");
  // Memberships are paid out to the publisher's connected account, so there's
  // nothing to enable until Stripe can actually charge on their behalf.
  if (!identity.connectedAccount?.charges_enabled)
    return Err("no_connected_account");

  const { error } = await supabaseServerClient
    .from("publication_membership_settings")
    .upsert(
      {
        publication: publicationUri,
        enabled: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "publication" },
    );
  if (error) {
    console.error("[membershipSettings] enable upsert failed:", error);
    return Err("database_error");
  }
  await revalidatePublicationSettingsPaths(publicationUri);
  return Ok(null);
}

// Disabling is not supported: active members hold direct-charge subscriptions on
// the publisher's connected account, so there is no safe "off" switch here yet.
export async function disableMemberships(
  _publicationUri: string,
): Promise<Result<null, ToggleError>> {
  return Err("unsupported");
}

export type MembershipTierInput = {
  id?: string;
  name: string;
  description?: string | null;
  billing: TierBilling;
  price_cents: number;
  annual_price_cents?: number | null;
  sort_order?: number;
};

export type SubscriberTierInput = {
  name: string;
  description?: string | null;
};

export async function updateSubscriberTier(
  publicationUri: string,
  tier: SubscriberTierInput,
): Promise<Result<null, "unauthorized" | "invalid_tier" | "database_error">> {
  const owner = await assertPublicationOwner(publicationUri);
  if (!owner) return Err("unauthorized");

  const name = tier.name.trim();
  const description = tier.description?.trim() || null;
  if (!name || name.length > 200 || (description?.length ?? 0) > 20_000)
    return Err("invalid_tier");

  const { error } = await supabaseServerClient
    .from("publication_membership_settings")
    .upsert(
      {
        publication: publicationUri,
        subscriber_tier_name: name,
        subscriber_tier_description: description,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "publication" },
    );
  if (error) {
    console.error("[membershipSettings] subscriber tier update failed:", error);
    return Err("database_error");
  }

  await revalidatePublicationSettingsPaths(publicationUri);
  return Ok(null);
}

// Stripe's minimum charge is $0.50; require at least $1 to leave room for fees.
const MIN_PRICE_CENTS = 100;

function validTierInput(tier: MembershipTierInput): boolean {
  const name = tier.name.trim();
  if (!name || name.length > 200) return false;
  if (!Number.isInteger(tier.price_cents) || tier.price_cents < MIN_PRICE_CENTS)
    return false;
  if (tier.billing !== "recurring" && tier.billing !== "one_time") return false;
  if (tier.billing === "one_time" && tier.annual_price_cents != null)
    return false;
  if (
    tier.annual_price_cents != null &&
    (!Number.isInteger(tier.annual_price_cents) ||
      tier.annual_price_cents < MIN_PRICE_CENTS)
  )
    return false;
  return true;
}

export async function upsertMembershipTier(
  publicationUri: string,
  tier: MembershipTierInput,
): Promise<Result<{ id: string }, TierError>> {
  const owner = await assertPublicationOwner(publicationUri);
  if (!owner) return Err("unauthorized");

  const name = tier.name.trim();

  const description = tier.description?.trim() || null;
  if (description && description.length > 20_000) return Err("invalid_tier");
  const stripeDescription = tierDescriptionPlainText(description);

  let existing = null;
  if (tier.id) {
    const { data } = await supabaseServerClient
      .from("publication_membership_tiers")
      .select("*")
      .eq("id", tier.id)
      .eq("publication", publicationUri)
      .maybeSingle();
    if (!data) return Err("tier_not_found");
    existing = data;
  }

  if (!validTierInput(tier)) return Err("invalid_tier");

  // Existing subscribers keep billing on their old Stripe price, so a
  // recurring price change would split the tier across two prices; offer a new
  // tier instead. One-time members already paid, so their tier reprices
  // freely — but no tier with members can change billing type, which would
  // leave subscriptions on a one-time tier or lifetime members on a recurring
  // one.
  const billingChanged = !!existing && existing.billing !== tier.billing;
  const recurringPriceChanged =
    !!existing &&
    tier.billing === "recurring" &&
    (existing.price_cents !== tier.price_cents ||
      existing.annual_price_cents !== (tier.annual_price_cents ?? null));
  if (existing && (billingChanged || recurringPriceChanged)) {
    const { count, error } = await supabaseServerClient
      .from("publication_memberships")
      .select("id", { count: "exact", head: true })
      .or(`tier.eq.${existing.id},pending_tier.eq.${existing.id}`)
      .in("status", LIVE_MEMBERSHIP_STATUSES);
    if (error) {
      console.error("[membershipSettings] member count failed:", error);
      return Err("database_error");
    }
    if (count) return Err("tier_has_members");
  }

  // Products and prices are provisioned on the publisher's connected account
  // (direct-charge model), so we need that account before touching Stripe.
  const stripeAccount = owner.connectedAccount?.stripe_account_id;
  if (!stripeAccount) return Err("no_connected_account");

  // Insert the row before touching Stripe so new tiers have an id to stamp
  // into the Product metadata; Stripe ids are written back afterwards.
  let rowId = existing?.id;
  if (!rowId) {
    const { data, error } = await supabaseServerClient
      .from("publication_membership_tiers")
      .insert({
        publication: publicationUri,
        name,
        description,
        billing: tier.billing,
        price_cents: tier.price_cents,
        annual_price_cents: tier.annual_price_cents ?? null,
        sort_order: tier.sort_order ?? 0,
        // Not offered to readers until Stripe provisioning succeeds; the
        // final update below flips it on.
        active: false,
      })
      .select("id")
      .single();
    if (error || !data) {
      console.error("[membershipSettings] tier insert failed:", error);
      return Err("database_error");
    }
    rowId = data.id;
  }

  const stripe = getStripe();
  let productId = existing?.stripe_product_id ?? null;
  let basePriceId = existing?.stripe_price_id ?? null;
  let annualPriceId = existing?.stripe_price_annual_id ?? null;
  const pricesToArchive: string[] = [];

  try {
    if (productId) {
      if (name !== existing?.name || description !== existing?.description) {
        await stripe.products.update(
          productId,
          { name, description: stripeDescription },
          { stripeAccount },
        );
      }
    } else {
      const product = await stripe.products.create(
        {
          name,
          ...(stripeDescription ? { description: stripeDescription } : {}),
          metadata: {
            kind: "publication_membership_tier",
            publication: publicationUri,
            tier_id: rowId,
          },
        },
        { idempotencyKey: `membership-tier-product-${rowId}`, stripeAccount },
      );
      productId = product.id;
    }

    // Stripe Prices are immutable: an amount or billing-type change means a
    // new Price and deactivating the old one (existing subscriptions keep
    // their old price).
    // Replaced prices are only archived after the DB points at their
    // successors: a leaked active price is harmless (checkout only uses ids
    // from the DB), but a DB row pointing at an archived price bricks the
    // tier for new members.
    const syncPrice = async (
      currentPriceId: string | null,
      currentAmount: number | null,
      newAmount: number | null,
      // null = a one-time (non-recurring) price.
      interval: "month" | "year" | null,
    ): Promise<string | null> => {
      if (
        currentPriceId &&
        !billingChanged &&
        currentAmount === newAmount &&
        newAmount != null
      ) {
        // A previous sync failure may have left this price archived; verify
        // before reusing so re-saving the same amount repairs the tier.
        const current = await stripe.prices.retrieve(currentPriceId, {
          stripeAccount,
        });
        if (current.active) return currentPriceId;
      }
      if (currentPriceId) pricesToArchive.push(currentPriceId);
      if (newAmount == null) return null;
      const price = await stripe.prices.create(
        {
          product: productId!,
          unit_amount: newAmount,
          currency: "usd",
          ...(interval ? { recurring: { interval } } : {}),
          metadata: {
            kind: "publication_membership_tier",
            publication: publicationUri,
            tier_id: rowId!,
          },
        },
        { stripeAccount },
      );
      return price.id;
    };

    basePriceId = await syncPrice(
      basePriceId,
      existing?.price_cents ?? null,
      tier.price_cents,
      tier.billing === "recurring" ? "month" : null,
    );
    annualPriceId = await syncPrice(
      annualPriceId,
      existing?.annual_price_cents ?? null,
      tier.annual_price_cents ?? null,
      "year",
    );
  } catch (e) {
    console.error("[membershipSettings] stripe sync failed:", e);
    return Err("stripe_error");
  }

  const { error } = await supabaseServerClient
    .from("publication_membership_tiers")
    .update({
      name,
      description,
      billing: tier.billing,
      price_cents: tier.price_cents,
      annual_price_cents: tier.annual_price_cents ?? null,
      sort_order: tier.sort_order ?? existing?.sort_order ?? 0,
      stripe_product_id: productId,
      stripe_price_id: basePriceId,
      stripe_price_annual_id: annualPriceId,
      active: true,
      updated_at: new Date().toISOString(),
    })
    .eq("id", rowId);
  if (error) {
    console.error("[membershipSettings] tier update failed:", error);
    return Err("database_error");
  }

  for (const priceId of pricesToArchive) {
    await stripe.prices
      .update(priceId, { active: false }, { stripeAccount })
      .catch((e) =>
        console.error("[membershipSettings] price archive failed:", e),
      );
  }
  await revalidatePublicationSettingsPaths(publicationUri);
  return Ok({ id: rowId });
}

// Soft delete: existing members keep their subscriptions (and access) until
// they cancel; the tier just stops being offered.
export async function deleteMembershipTier(
  publicationUri: string,
  tierId: string,
): Promise<Result<null, TierError>> {
  const owner = await assertPublicationOwner(publicationUri);
  if (!owner) return Err("unauthorized");
  const stripeAccount = owner.connectedAccount?.stripe_account_id;
  if (!stripeAccount) return Err("no_connected_account");

  const { data: existing } = await supabaseServerClient
    .from("publication_membership_tiers")
    .select("*")
    .eq("id", tierId)
    .eq("publication", publicationUri)
    .maybeSingle();
  if (!existing) return Err("tier_not_found");

  const stripe = getStripe();
  try {
    await releasePendingDowngradesToTier(existing.id);
    for (const priceId of [
      existing.stripe_price_id,
      existing.stripe_price_annual_id,
    ]) {
      if (priceId)
        await stripe.prices.update(
          priceId,
          { active: false },
          { stripeAccount },
        );
    }
    if (existing.stripe_product_id)
      await stripe.products.update(
        existing.stripe_product_id,
        { active: false },
        { stripeAccount },
      );
  } catch (e) {
    console.error("[membershipSettings] stripe deactivate failed:", e);
    return Err("stripe_error");
  }

  const { error } = await supabaseServerClient
    .from("publication_membership_tiers")
    .update({ active: false, updated_at: new Date().toISOString() })
    .eq("id", tierId);
  if (error) {
    console.error("[membershipSettings] tier delete failed:", error);
    return Err("database_error");
  }
  await revalidatePublicationSettingsPaths(publicationUri);
  return Ok(null);
}
