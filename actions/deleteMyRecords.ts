"use server";

import { getAuthIdentity } from "src/auth";
import { Err, Ok, type Result } from "src/result";
import {
  runRequestedPdsDeletion,
  type PdsDeletionResult,
} from "src/admin/deleteAccount";

// The logged-in account deletes its own Leaflet records from its PDS, if an
// admin has asked it to (account_deletion_requests).
export async function deleteMyLeafletRecords(): Promise<
  Result<PdsDeletionResult, string>
> {
  let identity = await getAuthIdentity();
  if (!identity?.atp_did) return Err("Log in with your Bluesky handle first.");
  try {
    return Ok(await runRequestedPdsDeletion(identity.id));
  } catch (e) {
    console.error("[delete-my-records]", e);
    return Err(e instanceof Error ? e.message : String(e));
  }
}
