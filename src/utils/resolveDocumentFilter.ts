import { cache } from "react";
import { supabaseServerClient } from "supabase/serverClient";
import { documentUriFilter } from "src/utils/uriHelpers";
import { findPostByPath } from "src/utils/postPaths";

/**
 * Resolves the trailing segment of a publication post URL to a documents
 * query filter. Documents publish under the `path` in their record — usually
 * "/<rkey>", but it can be any path — so match the path within the publication
 * first and fall back to treating the segment as an rkey.
 *
 * Takes the caller's already-resolved publication uri so the lookup stays an
 * indexed scan over that publication's membership rows — a miss (every 404
 * probe) costs the same as a hit.
 *
 * Per-request memoized: both generateMetadata and the page body resolve the
 * same segment, and this used to be one of the heavier queries in the post
 * path.
 */
export const resolveDocumentFilter = cache(async function resolveDocumentFilter(
  did: string,
  publicationUri: string,
  segment: string,
): Promise<string> {
  const uri = await findPostByPath(
    supabaseServerClient,
    publicationUri,
    segment,
  );
  return uri ? `uri.eq.${uri}` : documentUriFilter(did, segment);
});
