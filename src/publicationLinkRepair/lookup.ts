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

// Accounts whose subscriptions or recommendations name a just-migrated
// publication. Our subscription rows mostly carry the migrated uri by now, but
// the subscribers' own records may not.
export async function findAccountsLinkingTo(
  publicationUriMap: Record<string, string>,
  ownerDid: string,
): Promise<string[]> {
  const dids = new Set<string>();
  for (const [legacyUri, migratedUri] of Object.entries(publicationUriMap)) {
    if (legacyUri === migratedUri) continue;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabaseServerClient
        .from("publication_subscriptions")
        .select("identity")
        .in("publication", [migratedUri, legacyUri])
        .order("identity")
        .range(from, from + PAGE - 1);
      if (error)
        throw new Error(`Failed to fetch subscribers: ${error.message}`);
      for (const row of data) dids.add(row.identity);
      if (data.length < PAGE) break;
    }
    const { data, error } = await supabaseServerClient
      .from("publication_recommendations")
      .select("publication")
      .eq("recommendation", legacyUri);
    if (error)
      throw new Error(`Failed to fetch recommendations: ${error.message}`);
    for (const row of data) dids.add(new AtUri(row.publication).host);
  }
  dids.delete(ownerDid);
  return [...dids];
}
