import { getStripe } from "stripe/client";
import { supabaseServerClient } from "supabase/serverClient";
import {
  deriveConnectedAccountStatus,
  type ConnectedAccountStatus,
} from "stripe/accountStatus";
import type { StripeConnectCountry } from "stripe/connectCountries";
import { trackUserEvent } from "src/activeUserAnalytics";

// Platform fee taken from each membership payment, applied as
// application_fee_percent on the publisher's direct-charge subscription.
export const PLATFORM_FEE_BPS = 500; // 5%

export type ConnectedAccountState = {
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  status: ConnectedAccountStatus;
};

// Stripe Connect (Accounts v1) merchant account so the publisher can collect
// payments. The controller properties are the Standard-account configuration:
// full dashboard, Stripe collects its fees from the account, and Stripe carries
// loss liability. The publisher owns the account; members are charged directly
// on it and our platform cut arrives as application fees
// (application_fee_percent). Stripe fixes `country` at creation (the update
// endpoint has no such field), so the publisher must pick it before this runs.
export async function createConnectedMerchantAccount(args: {
  email: string;
  displayName?: string;
  identityId: string;
  country: StripeConnectCountry;
}) {
  return getStripe().accounts.create(
    {
      email: args.email,
      country: args.country,
      controller: {
        fees: { payer: "account" },
        losses: { payments: "stripe" },
        stripe_dashboard: { type: "full" },
      },
      // Stripe rejects card_payments unless transfers is requested with it,
      // even though we only take direct charges on the account.
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
      ...(args.displayName
        ? { business_profile: { name: args.displayName } }
        : {}),
      metadata: { identity_id: args.identityId },
    },
    // Keyed on the identity so a retried or concurrent onboarding call returns
    // the account already created instead of orphaning a second one. The suffix
    // versions the request shape: replaying an older key against a changed
    // request body inside Stripe's idempotency window would error instead of
    // creating. The country is part of the key for the same reason — a
    // publisher who picks a different country after a failed attempt should
    // get a fresh create, not an idempotency mismatch error.
    {
      idempotencyKey: `connect-account-v1c-${args.identityId}-${args.country}`,
    },
  );
}

// Single-use hosted onboarding link for the connected account.
export async function createOnboardingLink(args: {
  accountId: string;
  refreshUrl: string;
  returnUrl: string;
}) {
  return getStripe().accountLinks.create({
    account: args.accountId,
    type: "account_onboarding",
    refresh_url: args.refreshUrl,
    return_url: args.returnUrl,
  });
}

// Publishers hold full-dashboard accounts and can create subscriptions and
// invoices with arbitrary metadata on them, all of which reach the Connect
// webhook signed by Stripe. Before metadata naming a publication grants a
// membership, the object must live on that publication owner's account.
export async function isPublicationOwnerAccount(
  publication: string,
  stripeAccount: string,
): Promise<boolean> {
  const [pubRes, accountRes] = await Promise.all([
    supabaseServerClient
      .from("publications")
      .select("identity_did")
      .eq("uri", publication)
      .maybeSingle(),
    supabaseServerClient
      .from("stripe_connected_accounts")
      .select("identities(atp_did)")
      .eq("stripe_account_id", stripeAccount)
      .maybeSingle(),
  ]);
  if (pubRes.error) throw pubRes.error;
  if (accountRes.error) throw accountRes.error;
  const ownerDid = pubRes.data?.identity_did;
  return !!ownerDid && accountRes.data?.identities?.atp_did === ownerDid;
}

// Also works for accounts created via Accounts v2 before the v1 port: the v1
// Accounts endpoint returns the same charges_enabled/payouts_enabled/
// details_submitted flags for those.
export async function syncConnectedAccountState(
  stripeAccountId: string,
): Promise<ConnectedAccountState> {
  const account = await getStripe().accounts.retrieve(stripeAccountId);
  const flags = {
    charges_enabled: account.charges_enabled ?? false,
    payouts_enabled: account.payouts_enabled ?? false,
    details_submitted: account.details_submitted ?? false,
  };
  const requirements = (account.requirements ?? null) as any;
  const { data: previous } = await supabaseServerClient
    .from("stripe_connected_accounts")
    .select("identity_id, charges_enabled")
    .eq("stripe_account_id", stripeAccountId)
    .maybeSingle();
  await supabaseServerClient
    .from("stripe_connected_accounts")
    .update({
      ...flags,
      requirements,
      updated_at: new Date().toISOString(),
    })
    .eq("stripe_account_id", stripeAccountId);
  if (previous && !previous.charges_enabled && flags.charges_enabled)
    trackUserEvent({ id: previous.identity_id }, "connect_account_enabled");
  return {
    ...flags,
    status: deriveConnectedAccountStatus({ ...flags, requirements }),
  };
}
