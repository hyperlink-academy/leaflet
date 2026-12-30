import { cache } from "react";
import { supabaseServerClient } from "supabase/serverClient";
import { canonicalPublicationUri } from "src/utils/canonicalPublicationUri";
import { publicationNameOrUriFilter } from "src/utils/uriHelpers";

/**
 * Resolves the publication segment of a URL (a name or an rkey) to a
 * publications query filter.
 *
 * A publication renamed after its migration to site.standard keeps the old name
 * only on its legacy row, so matching by name alone would serve that stale row.
 * The match is followed through to the migrated publication when there is one.
 */
export const resolvePublicationFilter = cache(
  async function resolvePublicationFilter(
    did: string,
    nameOrRkey: string,
  ): Promise<string> {
    const filter = publicationNameOrUriFilter(did, nameOrRkey);
    const { data } = await supabaseServerClient
      .from("publications")
      .select("uri")
      .eq("identity_did", did)
      .or(filter)
      .order("uri", { ascending: false })
      .limit(1);
    const uri = data?.[0]?.uri;
    if (!uri) return filter;
    return `uri.eq."${await canonicalPublicationUri(uri, supabaseServerClient)}"`;
  },
);
