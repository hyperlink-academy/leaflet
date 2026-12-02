"use server";

import type { Result } from "src/result";
import { asAdmin } from "src/admin/asAdmin";
import { isAdminIdentity } from "src/adminAllowlist";
import { getProfiles, idResolver } from "src/identity";
import { restoreOAuthSession } from "src/atproto-oauth";
import { supabaseServerClient } from "supabase/serverClient";
import {
  createDeletionRequest,
  deleteAccountData,
  deletePdsRecords,
  getDeletionRequest,
  planAccountDeletion,
  type AccountDeletionPlan,
  type DeletionRequest,
  type PdsDeletionResult,
} from "src/admin/deleteAccount";

export type AccountToDelete = AccountDeletionPlan & {
  handle: string | null;
  // Whether the stored OAuth session still works, so their PDS records can be
  // deleted as them.
  canDeletePdsRecords: boolean;
  // A link sent to them to delete their own PDS records (see /delete-records).
  deletionRequest: DeletionRequest | null;
};

async function resolveIdentityId(query: string): Promise<string> {
  let q = query.trim().replace(/^@/, "");
  let column: "email" | "atp_did" = "atp_did";
  let value = q;
  if (q.includes("@")) column = "email";
  else if (!q.startsWith("did:")) {
    let did = await idResolver.handle.resolve(q).catch(() => undefined);
    if (!did) throw new Error(`Couldn't resolve the handle ${q}`);
    value = did;
  }
  let { data } = await supabaseServerClient
    .from("identities")
    .select("id")
    .eq(column, value)
    .maybeSingle()
    .throwOnError();
  if (!data) throw new Error(`No Leaflet account for ${q}`);
  return data.id;
}

export async function findAccountToDelete(
  query: string,
): Promise<Result<AccountToDelete, string>> {
  return asAdmin("delete-account", async () => {
    let identityId = await resolveIdentityId(query);
    let { plan } = await planAccountDeletion(identityId);
    if (isAdminIdentity(identityId))
      plan.blockers.push("This is an admin account.");
    let handle = plan.did
      ? (await getProfiles([plan.did])).get(plan.did)?.handle ?? null
      : null;
    let canDeletePdsRecords =
      !!plan.did && (await restoreOAuthSession(plan.did)).ok;
    let deletionRequest = await getDeletionRequest(identityId);
    return { ...plan, handle, canDeletePdsRecords, deletionRequest };
  });
}

export async function deleteAccountPdsRecords(
  identityId: string,
): Promise<Result<PdsDeletionResult, string>> {
  return asAdmin("delete-account", async () => {
    if (isAdminIdentity(identityId))
      throw new Error("Admin accounts can't be deleted here.");
    return deletePdsRecords(identityId);
  });
}

export async function deleteAccountDatabase(
  identityId: string,
): Promise<Result<{ storageErrors: string[] }, string>> {
  return asAdmin("delete-account", async () => {
    if (isAdminIdentity(identityId))
      throw new Error("Admin accounts can't be deleted here.");
    return deleteAccountData(identityId);
  });
}

export async function createAccountDeletionLink(
  identityId: string,
): Promise<Result<DeletionRequest, string>> {
  return asAdmin("delete-account", async () => {
    if (isAdminIdentity(identityId))
      throw new Error("Admin accounts can't be deleted here.");
    let { plan } = await planAccountDeletion(identityId);
    if (plan.blockers.length) throw new Error(plan.blockers.join(" "));
    await createDeletionRequest(identityId);
    return (await getDeletionRequest(identityId))!;
  });
}
