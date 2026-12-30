"use server";

import { drizzle } from "drizzle-orm/node-postgres";

import { email_auth_tokens, identities } from "drizzle/schema";
import { eq } from "drizzle-orm";
import { getAuthIdentity, setAuthToken } from "src/auth";
import type { AuthCodeError } from "src/authCodeErrors";
import { checkAuthCode, issueAuthCode } from "src/emailAuthCode";
import { Err, Ok, type Result } from "src/result";
import { mergeEmailIdentityIntoAtpIdentity } from "src/mergeIdentity";
import { backfillAtprotoSubscriptionsForIdentity } from "src/subscriptions/atproto";
import { readdressIdentitySubscriptions } from "src/subscriptions/email";
import { updateStripeCustomerEmails } from "stripe/wallet";
import { postAuthRedirect } from "src/postAuthRedirect";
import { applyAfterSignInAction } from "src/subscriptions/email";
import { pool } from "supabase/pool";
import { supabaseServerClient } from "supabase/serverClient";
import { LeafletConfirmEmail } from "emails/leafletConfirmEmail";
import { PubConfirmEmail } from "emails/pubConfirmEmail";
import {
  EMAIL_REGEX,
  sendConfirmationEmail,
} from "src/utils/confirmationEmail";
import { linkOrphanedEmailSubscribers } from "src/utils/linkOrphanedEmailSubscribers";
import {
  signupSourceProperties,
  trackUserEvent,
} from "src/activeUserAnalytics";
import { parseActionFromSearchParam } from "app/api/oauth/[route]/afterSignInActions";

// When the email-login flow is entered as part of subscribing to a publication
// (the embedded subscribe form and the in-app subscribe button both route
// through it), the confirmation code is sent with a subscription-specific email
// instead of the generic "sign in" one.
export type AuthEmailSubscription = {
  publicationName?: string;
  publicationUrl?: string;
  publicationIcon?: string;
};

async function sendAuthCode(email: string, code: string) {
  await sendConfirmationEmail({
    to: email,
    subject: `Your authentication code for Leaflet is ${code}`,
    template: (
      <LeafletConfirmEmail
        code={code}
        title="Sign in to Leaflet"
        message="Paste this code to sign in"
        assetsBaseUrl={process.env.NEXT_PUBLIC_APP_URL || "https://leaflet.pub"}
      />
    ),
    text: `Paste this code to login to Leaflet:\n\n${code}\n`,
    devLogTag: "auth code",
    code,
  });
}

async function sendSubscriptionAuthCode(
  email: string,
  code: string,
  subscription: AuthEmailSubscription,
) {
  await sendConfirmationEmail({
    to: email,
    subject: `Your subscription code is ${code}`,
    template: (
      <PubConfirmEmail
        code={code}
        publicationName={subscription.publicationName}
        publicationUrl={subscription.publicationUrl}
        publicationIcon={subscription.publicationIcon}
        assetsBaseUrl={process.env.NEXT_PUBLIC_APP_URL || "https://leaflet.pub"}
      />
    ),
    text: `Paste this code to confirm your subscription:\n\n${code}\n`,
    devLogTag: "subscriber",
    code,
  });
}

export async function requestAuthEmailToken(
  emailNonNormalized: string,
  subscription?: AuthEmailSubscription,
) {
  return mintAuthEmailToken(emailNonNormalized, (email, code) =>
    subscription
      ? sendSubscriptionAuthCode(email, code, subscription)
      : sendAuthCode(email, code),
  );
}

async function mintAuthEmailToken(
  emailNonNormalized: string,
  send: (email: string, code: string) => Promise<void>,
) {
  let email = emailNonNormalized.toLowerCase();
  const { id, code } = await issueAuthCode(drizzle(pool), email, "sign_in");
  if (code) await send(email, code);
  return id;
}

// `signup` describes where the sign-in was entered from, for the signup event.
export async function confirmEmailAuthToken(
  tokenId: string,
  code: string,
  signup: Parameters<typeof signupSourceProperties>[0] = {},
): Promise<Result<typeof email_auth_tokens.$inferSelect, AuthCodeError>> {
  const db = drizzle(pool);

  const checked = await checkAuthCode(db, tokenId, code);
  if (!checked.ok) return checked;
  const { email } = checked.value;

  let identityID;
  let [identity] = await db
    .select()
    .from(identities)
    .where(eq(identities.email, email));
  if (!identity) {
    const { data: newIdentity } = await supabaseServerClient
      .from("identities")
      .insert({ email })
      .select()
      .single();
    identityID = newIdentity!.id;
    trackUserEvent({ id: identityID }, "signup", {
      method: "email",
      ...signupSourceProperties(signup),
    });
  } else {
    identityID = identity.id;
  }

  await linkOrphanedEmailSubscribers(identityID, email);

  const [confirmedToken] = await db
    .update(email_auth_tokens)
    .set({
      confirmed: true,
      identity: identityID,
    })
    .where(eq(email_auth_tokens.id, tokenId))
    .returning();

  await setAuthToken(confirmedToken.id);

  return Ok(confirmedToken);
}

// Confirms a code and returns where to send the browser. The session is minted
// first-party on the main site; for a custom-domain target postAuthRedirect
// routes through its receive_auth_callback so the session lands there too.
export async function confirmEmailLogin(
  tokenId: string,
  code: string,
  redirect: string,
  action: string | null = null,
): Promise<Result<{ url: string }, AuthCodeError>> {
  let res = await confirmEmailAuthToken(tokenId, code, {
    action: parseActionFromSearchParam(action),
    page: redirect,
  });
  if (!res.ok) return res;
  let confirmed = res.value;

  let finalRedirect = await applyAfterSignInAction(
    action,
    redirect,
    confirmed.email,
    confirmed.identity,
  );
  return Ok({ url: await postAuthRedirect(finalRedirect, confirmed.id) });
}

async function sendEmailChangeCode(email: string, code: string) {
  await sendConfirmationEmail({
    to: email,
    subject: `Your Leaflet confirmation code is ${code}`,
    template: (
      <LeafletConfirmEmail
        code={code}
        title="Confirm your new email"
        message="Paste this code to set this address as the email for your Leaflet account"
        assetsBaseUrl={process.env.NEXT_PUBLIC_APP_URL || "https://leaflet.pub"}
      />
    ),
    text: `Paste this code to set this address as the email for your Leaflet account:\n\n${code}\n`,
    devLogTag: "email change",
    code,
  });
}

export type AccountEmailChangeError =
  | "unauthorized"
  | "invalid_email"
  | "same_email"
  | AuthCodeError
  | "email_belongs_to_other_account"
  | "database_error";

export async function requestAccountEmailChange(
  emailRaw: string,
): Promise<Result<{ tokenId: string }, AccountEmailChangeError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("unauthorized");
  const email = emailRaw.trim().toLowerCase();
  if (!EMAIL_REGEX.test(email)) return Err("invalid_email");
  if (identity.email?.toLowerCase() === email) return Err("same_email");
  const tokenId = await mintAuthEmailToken(email, sendEmailChangeCode);
  return Ok({ tokenId });
}

export async function confirmAccountEmailChange(
  tokenId: string,
  code: string,
): Promise<Result<{ email: string }, AccountEmailChangeError>> {
  const identity = await getAuthIdentity();
  if (!identity) return Err("unauthorized");

  const checked = await checkAuthCode(drizzle(pool), tokenId, code);
  if (!checked.ok) return checked;
  const { email } = checked.value;

  const { data: existing } = await supabaseServerClient
    .from("identities")
    .select("id, atp_did")
    .eq("email", email)
    .maybeSingle();

  if (existing && existing.id !== identity.id) {
    if (existing.atp_did || !identity.atp_did)
      return Err("email_belongs_to_other_account");
    const merged = await mergeEmailIdentityIntoAtpIdentity({
      sourceId: existing.id,
      targetId: identity.id,
    });
    if (!merged.ok) return Err("database_error");
  } else {
    const { error } = await supabaseServerClient
      .from("identities")
      .update({ email })
      .eq("id", identity.id);
    if (error) {
      console.error("[emailAuth] set account email failed:", error);
      return Err("database_error");
    }
    await linkOrphanedEmailSubscribers(identity.id, email);
    if (identity.atp_did)
      await backfillAtprotoSubscriptionsForIdentity(
        identity.id,
        identity.atp_did,
      );
  }

  await readdressIdentitySubscriptions(identity.id, email);
  await updateStripeCustomerEmails(identity.id, email);
  await supabaseServerClient
    .from("email_auth_tokens")
    .delete()
    .eq("id", tokenId);
  return Ok({ email });
}
