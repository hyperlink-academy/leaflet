import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "supabase/database.types";
import { standardPublicationUri } from "src/utils/standardPublicationUri";

// Both rows of a migrated publication stay in the database, and pages, links
// and other clients can still hand us the legacy uri. Anything recording a
// reference to a publication should point it at the migrated one. A publication
// whose owner hasn't migrated keeps its legacy uri.
export async function canonicalPublicationUri(
  uri: string,
  supabase: SupabaseClient<Database>,
): Promise<string> {
  const standard = standardPublicationUri(uri);
  if (standard === uri) return uri;
  const { data, error } = await supabase
    .from("publications")
    .select("uri")
    .eq("uri", standard)
    .maybeSingle();
  // Falling back to the legacy uri here would write the wrong reference.
  if (error)
    throw new Error(`Failed to look up publication ${uri}: ${error.message}`);
  return data?.uri ?? uri;
}
