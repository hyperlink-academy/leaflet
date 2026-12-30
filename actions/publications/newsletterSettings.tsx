"use server";

import { drizzle } from "drizzle-orm/node-postgres";
import { pool } from "supabase/pool";
import type { AuthCodeError } from "src/authCodeErrors";
import {
  checkLatestAuthCode,
  deleteAuthCode,
  issueAuthCode,
} from "src/emailAuthCode";
import { getAuthIdentity } from "src/auth";
import { supabaseServerClient } from "supabase/serverClient";
import { revalidatePublicationSettingsPaths } from "src/utils/revalidatePublication";
import { LeafletConfirmEmail } from "emails/leafletConfirmEmail";
import { Ok, Err, type Result } from "src/result";
import { loadPaidMembers } from "src/emailPosts/broadcast";
import { disableEmailSubscription } from "src/subscriptions/email";
import {
  EMAIL_REGEX,
  sendConfirmationEmail,
  type ConfirmationError,
} from "src/utils/confirmationEmail";

type ToggleError = "unauthorized" | "database_error";
type SetReplyToError =
  | "unauthorized"
  | "invalid_email"
  | "database_error"
  | ConfirmationError;
type RemoveSubscriberError = "unauthorized" | "paid_member" | "database_error";
type ConfirmError =
  | "unauthorized"
  | "no_pending_verification"
  | AuthCodeError
  | ConfirmationError;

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

export async function enableNewsletter(
  publicationUri: string,
): Promise<Result<null, ToggleError>> {
  if (!(await assertPublicationOwner(publicationUri)))
    return Err("unauthorized");

  const { error } = await supabaseServerClient
    .from("publication_newsletter_settings")
    .upsert(
      {
        publication: publicationUri,
        enabled: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "publication" },
    );
  if (error) {
    console.error("[newsletterSettings] enable upsert failed:", error);
    return Err("database_error");
  }
  await revalidatePublicationSettingsPaths(publicationUri);
  return Ok(null);
}

export async function disableNewsletter(
  publicationUri: string,
): Promise<Result<null, ToggleError>> {
  if (!(await assertPublicationOwner(publicationUri)))
    return Err("unauthorized");

  const { error } = await supabaseServerClient
    .from("publication_newsletter_settings")
    .update({
      enabled: false,
      updated_at: new Date().toISOString(),
    })
    .eq("publication", publicationUri);
  if (error) {
    console.error("[newsletterSettings] disable update failed:", error);
    return Err("database_error");
  }
  await revalidatePublicationSettingsPaths(publicationUri);
  return Ok(null);
}

// If the email matches the user's identity email we trust the address and
// skip the confirmation flow.
export async function setReplyToEmail(
  publicationUri: string,
  emailRaw: string,
): Promise<Result<{ verification_required: boolean }, SetReplyToError>> {
  const identity = await assertPublicationOwner(publicationUri);
  if (!identity) return Err("unauthorized");

  const email = emailRaw.trim().toLowerCase();
  if (!EMAIL_REGEX.test(email)) return Err("invalid_email");

  const identityEmail = identity.email?.trim().toLowerCase() ?? null;
  const trustedMatch = identityEmail !== null && identityEmail === email;

  if (trustedMatch) {
    const { error } = await supabaseServerClient
      .from("publication_newsletter_settings")
      .upsert(
        {
          publication: publicationUri,
          reply_to_email: email,
          reply_to_verified_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "publication" },
      );
    if (error) {
      console.error(
        "[newsletterSettings] trusted reply-to upsert failed:",
        error,
      );
      return Err("database_error");
    }
    return Ok({ verification_required: false });
  }

  const { error } = await supabaseServerClient
    .from("publication_newsletter_settings")
    .upsert(
      {
        publication: publicationUri,
        reply_to_email: email,
        reply_to_verified_at: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "publication" },
    );
  if (error) {
    console.error("[newsletterSettings] reply-to upsert failed:", error);
    return Err("database_error");
  }

  const { code } = await issueAuthCode(drizzle(pool), email, "reply_to");
  if (!code) return Ok({ verification_required: true });

  const sent = await sendConfirmationEmail({
    to: email,
    subject: `Your newsletter reply-to code is ${code}`,
    template: (
      <LeafletConfirmEmail
        code={code}
        assetsBaseUrl={process.env.NEXT_PUBLIC_APP_URL || "https://leaflet.pub"}
      />
    ),
    text: `Paste this code to verify your newsletter reply-to address:\n\n${code}\n`,
    devLogTag: "newsletter reply-to",
    code,
  });
  if (!sent) return Err("email_send_failed");

  return Ok({ verification_required: true });
}

export async function confirmReplyToVerification(
  publicationUri: string,
  code: string,
): Promise<Result<null, ConfirmError>> {
  if (!(await assertPublicationOwner(publicationUri)))
    return Err("unauthorized");

  const { data: settings } = await supabaseServerClient
    .from("publication_newsletter_settings")
    .select("reply_to_email, reply_to_verified_at")
    .eq("publication", publicationUri)
    .maybeSingle();

  if (!settings?.reply_to_email || settings.reply_to_verified_at)
    return Err("no_pending_verification");

  const db = drizzle(pool);
  const checked = await checkLatestAuthCode(
    db,
    settings.reply_to_email,
    code,
    "reply_to",
  );
  if (!checked.ok) return checked;

  const { error } = await supabaseServerClient
    .from("publication_newsletter_settings")
    .update({
      reply_to_verified_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("publication", publicationUri)
    .eq("reply_to_email", settings.reply_to_email);
  if (error) {
    console.error("[newsletterSettings] confirm update failed:", error);
    return Err("database_error");
  }
  await deleteAuthCode(db, checked.value.tokenId);

  return Ok(null);
}

export async function clearReplyToEmail(
  publicationUri: string,
): Promise<Result<null, ToggleError>> {
  if (!(await assertPublicationOwner(publicationUri)))
    return Err("unauthorized");

  const { error } = await supabaseServerClient
    .from("publication_newsletter_settings")
    .update({
      reply_to_email: null,
      reply_to_verified_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("publication", publicationUri);
  if (error) {
    console.error("[newsletterSettings] clear reply-to failed:", error);
    return Err("database_error");
  }
  return Ok(null);
}

// Unsubscribes rather than deletes, so a send already in flight can still log
// its events against the row. Paid members keep their row: it's how their
// membership gets delivered.
export async function removeEmailSubscriber(
  publicationUri: string,
  subscriberId: string,
): Promise<Result<null, RemoveSubscriberError>> {
  if (!(await assertPublicationOwner(publicationUri)))
    return Err("unauthorized");

  const { data: subscriber, error: readError } = await supabaseServerClient
    .from("publication_email_subscribers")
    .select("id, state, identity_id, email")
    .eq("id", subscriberId)
    .eq("publication", publicationUri)
    .maybeSingle();
  if (readError) {
    console.error("[newsletterSettings] subscriber read failed:", readError);
    return Err("database_error");
  }
  if (!subscriber) return Ok(null);

  if ((await loadPaidMembers(publicationUri))(subscriber))
    return Err("paid_member");

  return disableEmailSubscription(publicationUri, null, [subscriber]);
}
