import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "supabase/database.types";
import { canonicalPublicationUri } from "src/utils/canonicalPublicationUri";

// Mirrors a subscription record seen on the firehose into
// publication_subscriptions.
export async function indexSubscription(
  supabase: SupabaseClient<Database>,
  args: { uri: string; did: string; publication: string; record: Json },
): Promise<void> {
  const publication = await canonicalPublicationUri(args.publication, supabase);

  // The table is keyed on (publication, identity) but uri is unique too, so a
  // record edited to point at another publication would collide with its own
  // previous row.
  const { error: staleError } = await supabase
    .from("publication_subscriptions")
    .delete()
    .eq("uri", args.uri)
    .neq("publication", publication);
  if (staleError)
    console.error("[indexSubscription] stale row delete failed:", staleError);

  const { error } = await supabase.from("publication_subscriptions").upsert({
    uri: args.uri,
    identity: args.did,
    publication,
    record: args.record,
  });
  if (error) console.error("[indexSubscription] upsert failed:", error);
}
