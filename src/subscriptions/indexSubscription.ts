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

  const { data: previous, error: previousError } = await supabase
    .from("publication_subscriptions")
    .select("publication")
    .eq("uri", args.uri)
    .maybeSingle();
  if (previousError) fail("read", previousError);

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
      // This record's own row is already there. The two rows still cover the
      // two records, so leave them where they are.
      if (error?.code === "23505") publication = occupantNamed;
      else if (error) fail("move", error);
    }
  }

  const { data: moved, error: moveError } = await supabase
    .from("publication_subscriptions")
    .update({ publication, record: args.record })
    .eq("uri", args.uri)
    .select("uri");
  if (moveError) {
    if (moveError.code !== "23505") fail("move", moveError);
    // Another record's row already holds the account's subscription to this
    // publication, so this record's row, filed under what it used to name, can
    // go without the account losing anything.
    const { error } = await supabase
      .from("publication_subscriptions")
      .delete()
      .eq("uri", args.uri);
    if (error) fail("replace", error);
    if (occupant && isCopy(occupant.uri, args.uri)) {
      const { error } = await supabase
        .from("publication_subscriptions")
        .update({ uri: args.uri, record: args.record })
        .eq("uri", occupant.uri);
      if (error) fail("take over", error);
    }
  } else if (moved.length === 0) {
    const { error } = await supabase.from("publication_subscriptions").upsert({
      uri: args.uri,
      identity: args.did,
      publication,
      record: args.record,
    });
    if (error) fail("upsert", error);
  }

  if (previous && previous.publication !== publication)
    await promoteRemaining(supabase, previous.publication, args.did);
}

// Files a pub.leaflet record's row under the site.standard copy the migration
// made of it. The firehose may have indexed the copy already, in which case the
// original's row is the one to drop. Safe to repeat.
export async function replaceWithMigratedCopy(
  supabase: SupabaseClient<Database>,
  args: { original: string; copy: string; publication: string; record: Json },
): Promise<void> {
  const { error } = await supabase
    .from("publication_subscriptions")
    .update({
      uri: args.copy,
      publication: args.publication,
      record: args.record,
    })
    .eq("uri", args.original);
  if (!error) return;
  if (error.code !== "23505") fail("migrate", error);
  const { error: deleteError } = await supabase
    .from("publication_subscriptions")
    .delete()
    .eq("uri", args.original);
  if (deleteError) fail("migrate", deleteError);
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

  await promoteRemaining(supabase, row.publication, row.identity);
}

// Once an account's row under `publication` is gone, its other record, if it
// has one, is the lone one.
async function promoteRemaining(
  supabase: SupabaseClient<Database>,
  publication: string,
  did: string,
): Promise<void> {
  const legacy = legacyPublicationUri(publication);
  if (legacy === publication) return;
  const { error } = await supabase
    .from("publication_subscriptions")
    .update({ publication })
    .eq("publication", legacy)
    .eq("identity", did);
  // Already covered by a row written in the meantime.
  if (error && error.code !== "23505") fail("promote", error);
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
