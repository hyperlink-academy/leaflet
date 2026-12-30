import { supabaseServerClient } from "supabase/serverClient";
import type { Json } from "supabase/database.types";

// Work to pick up at the account's next sign-in, when there's a live OAuth
// session to do it with (see the OAuth callback).
type IdentityFlag = "needsStandardSiteMigration" | "needsPublicationLinkRepair";

// Flags share identities.metadata, so set one without dropping the others.
export async function setIdentityFlag(
  did: string,
  flag: IdentityFlag,
  value: boolean,
): Promise<void> {
  const { data: identity, error } = await supabaseServerClient
    .from("identities")
    .select("metadata")
    .eq("atp_did", did)
    .maybeSingle();
  if (error) throw new Error(`Failed to read metadata: ${error.message}`);
  if (!identity) return;
  const metadata = { ...(identity.metadata as Record<string, Json> | null) };
  if (Boolean(metadata[flag]) === value) return;
  if (value) metadata[flag] = true;
  else delete metadata[flag];
  const { error: updateError } = await supabaseServerClient
    .from("identities")
    .update({ metadata: Object.keys(metadata).length > 0 ? metadata : null })
    .eq("atp_did", did);
  if (updateError)
    throw new Error(`Failed to update metadata: ${updateError.message}`);
}
