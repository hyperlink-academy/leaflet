import { AtUri } from "@atproto/syntax";
import { supabaseServerClient } from "supabase/serverClient";
import { standardPublicationUri } from "src/utils/standardPublicationUri";

// Uris go in the query string, so long lists have to be split.
const URI_CHUNK = 50;
const PAGE = 1000;

// The subset of `legacyUris` whose owner has migrated.
export async function findMigrated(legacyUris: string[]): Promise<Set<string>> {
  const migrated = new Set<string>();
  for (let i = 0; i < legacyUris.length; i += URI_CHUNK) {
    const chunk = legacyUris.slice(i, i + URI_CHUNK);
    const { data, error } = await supabaseServerClient
      .from("publications")
      .select("uri")
      .in("uri", chunk.map(standardPublicationUri));
    if (error)
      throw new Error(`Failed to look up publications: ${error.message}`);
    const found = new Set(data.map((p) => p.uri));
    for (const uri of chunk)
      if (found.has(standardPublicationUri(uri))) migrated.add(uri);
  }
  return migrated;
}

async function allPages<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error)
      throw new Error(`Failed to look up publication links: ${error.message}`);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

// Accounts whose subscriptions or recommendations may still name these legacy
// publications, the owner's own included. Our subscription rows mostly carry
// the migrated uri by now, but the subscribers' own records may not.
export async function findAccountsLinkingTo(
  legacyUris: string[],
): Promise<string[]> {
  const dids = new Set<string>();
  for (const legacyUri of legacyUris) {
    const uris = [legacyUri, standardPublicationUri(legacyUri)];
    const subscriptions = await allPages((from, to) =>
      supabaseServerClient
        .from("publication_subscriptions")
        .select("identity")
        .in("publication", uris)
        .order("identity")
        .order("publication")
        .range(from, to),
    );
    for (const row of subscriptions) dids.add(row.identity);
    const recommendations = await allPages((from, to) =>
      supabaseServerClient
        .from("publication_recommendations")
        .select("publication")
        .eq("recommendation", legacyUri)
        .order("publication")
        .range(from, to),
    );
    for (const row of recommendations)
      dids.add(new AtUri(row.publication).host);
    dids.add(new AtUri(legacyUri).host);
  }
  return [...dids];
}

// The publications an account is subscribed to on our side, under their
// migrated uris.
export async function findSubscribedPublications(
  did: string,
): Promise<Set<string>> {
  const rows = await allPages((from, to) =>
    supabaseServerClient
      .from("publication_subscriptions")
      .select("publication")
      .eq("identity", did)
      .order("publication")
      .range(from, to),
  );
  return new Set(rows.map((r) => standardPublicationUri(r.publication)));
}
