"use server";

import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import type { Result } from "src/result";
import { asAdmin } from "src/admin/asAdmin";
import { isAdminIdentity } from "src/adminAllowlist";
import { getProfiles, idResolver } from "src/identity";
import { restoreOAuthSession } from "src/atproto-oauth";
import { buildOauthLoginUrl, MAIN_SITE_URL } from "src/utils/customDomain";
import { pool } from "supabase/pool";
import { inngest, events } from "app/api/inngest/client";
import {
  planAccountDeletion,
  type AccountDeletionOutcome,
  type AccountDeletionPlan,
} from "src/admin/deleteAccount";

export type AccountToDelete = AccountDeletionPlan & {
  handle: string | null;
  // Whether the stored OAuth session still works, so their PDS records can be
  // deleted as them.
  canDeletePdsRecords: boolean;
  // Logging in through this stores a fresh session. It's a separate login,
  // so an email account they're signed in with isn't linked or merged into
  // this one.
  loginUrl: string | null;
};

async function resolveIdentityId(query: string): Promise<string> {
  let q = query.trim().replace(/^@/, "");
  let did = q;
  if (!q.includes("@") && !q.startsWith("did:")) {
    let resolved = await idResolver.handle.resolve(q).catch(() => undefined);
    if (!resolved) throw new Error(`Couldn't resolve the handle ${q}`);
    did = resolved;
  }
  let { rows } = await drizzle(pool).execute<{ id: string }>(
    q.includes("@")
      ? sql`select id from identities where lower(email) = lower(${q})`
      : sql`select id from identities where atp_did = ${did}`,
  );
  if (rows.length === 0) throw new Error(`No Leaflet account for ${q}`);
  if (rows.length > 1)
    throw new Error(`${rows.length} Leaflet accounts match ${q}`);
  return rows[0].id;
}

export async function findAccountToDelete(
  query: string,
): Promise<Result<AccountToDelete, string>> {
  return asAdmin("delete-account", async () => {
    let snapshot = await planAccountDeletion(await resolveIdentityId(query));
    if (!snapshot) throw new Error(`No Leaflet account for ${query.trim()}`);
    let { plan } = snapshot;
    let handle = plan.did
      ? (await getProfiles([plan.did])).get(plan.did)?.handle ?? null
      : null;
    let canDeletePdsRecords =
      !!plan.did && (await restoreOAuthSession(plan.did)).ok;
    let loginUrl = plan.did
      ? MAIN_SITE_URL +
        buildOauthLoginUrl({ handle: plan.did, addAccount: true })
      : null;
    return { ...plan, handle, canDeletePdsRecords, loginUrl };
  });
}

// Starts the delete_account workflow; its blockers are checked again there.
export async function startAccountDeletion(
  identityId: string,
  opts: { deletePdsRecords: boolean },
): Promise<Result<{ eventId: string }, string>> {
  return asAdmin("delete-account", async (admin) => {
    let { rows } = await drizzle(pool).execute<{
      id: string;
      atp_did: string | null;
    }>(sql`select id, atp_did from identities where id = ${identityId}`);
    let identity = rows[0];
    if (!identity) throw new Error("Account not found");
    if (isAdminIdentity(identity.id))
      throw new Error("Admin accounts can't be deleted here.");
    let deletePdsRecords = opts.deletePdsRecords && !!identity.atp_did;
    if (deletePdsRecords && !(await restoreOAuthSession(identity.atp_did!)).ok)
      throw new Error(
        "Their login session has expired, so their PDS records can't be deleted as them.",
      );
    let { ids } = await inngest.send(
      events.adminAccountDeleteRequested.create({
        identityId: identity.id,
        did: identity.atp_did ?? "",
        deletePdsRecords,
        requestedBy: admin.id,
      }),
    );
    return { eventId: ids[0] };
  });
}

export type AccountDeletionRun =
  | { state: "running" }
  | { state: "finished"; outcome: AccountDeletionOutcome }
  | { state: "failed"; error: string };

type InngestRun = { status: string; output?: unknown };

// From Inngest's REST API: the run the event started, and its output once it
// finishes.
export async function getAccountDeletionRun(
  eventId: string,
): Promise<Result<AccountDeletionRun, string>> {
  return asAdmin("delete-account", async () => {
    let signingKey = inngest.signingKey;
    let res = await fetch(
      new URL(
        `v1/events/${encodeURIComponent(eventId)}/runs`,
        inngest.apiBaseUrl,
      ),
      {
        headers: signingKey ? { Authorization: `Bearer ${signingKey}` } : {},
        cache: "no-store",
      },
    );
    if (!res.ok)
      throw new Error(`Inngest answered ${res.status} for the run's status`);
    let { data } = (await res.json()) as { data?: InngestRun[] };
    let run = data?.[0];
    if (!run || run.status === "Running" || run.status === "Queued")
      return { state: "running" };
    if (run.status === "Completed")
      return {
        state: "finished",
        outcome: run.output as AccountDeletionOutcome,
      };
    let output = run.output as { message?: unknown; error?: unknown } | null;
    let message =
      typeof output?.message === "string"
        ? output.message
        : typeof output?.error === "string"
          ? output.error
          : null;
    return {
      state: "failed",
      error: message ? `${run.status}: ${message}` : run.status,
    };
  });
}
