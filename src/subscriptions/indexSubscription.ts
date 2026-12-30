import { AtUri } from "@atproto/syntax";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "supabase/database.types";
import { canonicalPublicationUri } from "src/utils/canonicalPublicationUri";
import { publicationUriVariants } from "src/utils/publicationUriVariants";
import { standardPublicationUri } from "src/utils/standardPublicationUri";

// Mirrors subscription records seen on the firehose into
// publication_subscriptions, which holds one row per (publication, identity)
// and one per record uri.
//
// An account can hold two records for one publication, one naming its legacy
// uri and one its migrated uri. Each then keeps a row under the uri it names
// (readers treat the two uris as the same publication), so deleting one record
// can't drop the other's row. A lone record is always filed under the migrated
// uri.
//
// The firehose doesn't redeliver an event whose handler failed, so every step
// is a single statement that leaves the account subscribed if a later one
// fails.
export async function indexSubscription(
  supabase: SupabaseClient<Database>,
  args: { uri: string; did: string; publication: string; record: Json },
): Promise<void> {
  const named = args.publication;
  let publication = await canonicalPublicationUri(named, supabase);

  const { data: occupant, error: occupantError } = await supabase
    .from("publication_subscriptions")
    .select("uri, record")
    .eq("publication", publication)
    .eq("identity", args.did)
    .neq("uri", args.uri)
    .maybeSingle();
  if (occupantError) fail("read", occupantError);

  if (occupant && isCopy(occupant.uri, args.uri)) {
    // The migration copied each pub.leaflet record to site.standard under the
    // same rkey; the copy is the one to remember.
    if (isStandardRecord(occupant.uri)) return;
  } else if (occupant && publication !== named) {
    publication = named;
  } else if (occupant) {
    const occupantNamed = (occupant.record as { publication?: unknown } | null)
      ?.publication;
    if (
      typeof occupantNamed === "string" &&
      occupantNamed !== publication &&
      standardPublicationUri(occupantNamed) === publication
    ) {
      const { error } = await supabase
        .from("publication_subscriptions")
        .update({ publication: occupantNamed })
        .eq("uri", occupant.uri);
      if (error) fail("move", error);
    }
  }

  const { data: moved, error: moveError } = await supabase
    .from("publication_subscriptions")
    .update({ publication, record: args.record })
    .eq("uri", args.uri)
    .select("uri");
  if (!moveError && moved.length > 0) return;
  // A unique violation means another record already fills the row this one
  // would move to: write over that row, once this one has let go of its uri.
  if (moveError) {
    if (moveError.code !== "23505") fail("move", moveError);
    const { error } = await supabase
      .from("publication_subscriptions")
      .delete()
      .eq("uri", args.uri);
    if (error) fail("replace", error);
  }

  const { error } = await supabase.from("publication_subscriptions").upsert({
    uri: args.uri,
    identity: args.did,
    publication,
    record: args.record,
  });
  if (error) fail("upsert", error);
}

export async function removeIndexedSubscription(
  supabase: SupabaseClient<Database>,
  uri: string,
): Promise<void> {
  const { data: removed, error } = await supabase
    .from("publication_subscriptions")
    .delete()
    .eq("uri", uri)
    .select("publication, identity");
  if (error) fail("delete", error);
  const row = removed?.[0];
  if (!row) return;

  // The account's other record, if it has one, is now the lone one.
  const legacy = legacyPublicationUri(row.publication);
  if (legacy === row.publication) return;
  const { error: promoteError } = await supabase
    .from("publication_subscriptions")
    .update({ publication: row.publication })
    .eq("publication", legacy)
    .eq("identity", row.identity);
  if (promoteError) fail("promote", promoteError);
}

function legacyPublicationUri(uri: string): string {
  return publicationUriVariants(uri).at(-1)!;
}

function isStandardRecord(uri: string): boolean {
  return new AtUri(uri).collection === "site.standard.graph.subscription";
}

function isCopy(a: string, b: string): boolean {
  return new AtUri(a).rkey === new AtUri(b).rkey;
}

function fail(step: string, error: { message: string }): never {
  throw new Error(`Indexing subscription: ${step} failed: ${error.message}`);
}
