import { cache } from "react";
import { supabaseServerClient } from "supabase/serverClient";
import { publicationUriVariants } from "src/utils/publicationUriVariants";
import { documentUriFilter, documentUriVariants } from "src/utils/uriHelpers";

/**
 * Resolves the trailing segment of a publication post URL to a documents
 * query filter. Documents publish under the `path` in their record — usually
 * "/<rkey>", but records written by other clients can use any path — so match
 * the record path within the publication first and fall back to treating the
 * segment as an rkey.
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
  const path = segment.startsWith("/") ? segment : "/" + segment;
  // Posts can still be filed under the legacy uri of a migrated publication.
  const publicationUris = publicationUriVariants(publicationUri);
  const { data } = await supabaseServerClient
    .from("documents_in_publications")
    .select("document, publication, documents!inner(uri)")
    .in("publication", publicationUris)
    // Record paths may be stored with or without the leading slash
    .in("documents.data->>path", [path, path.slice(1)]);

  // A path can legally appear on more than one document; the newest uri wins.
  const newest = (rows: { document: string }[]) =>
    rows.reduce<string | undefined>(
      (max, row) => (!max || row.document > max ? row.document : max),
      undefined,
    );
  const filedHere = newest(
    (data ?? []).filter((row) => row.publication === publicationUri),
  );
  if (filedHere) return `uri.eq.${filedHere}`;
  const filedUnderLegacy = newest(data ?? []);
  if (!filedUnderLegacy) return documentUriFilter(did, segment);

  // Prev/next and canonical links address posts by rkey, so one of the
  // publication's own posts comes before a legacy-filed path.
  const rkeyUris = documentUriVariants(did, segment);
  if (rkeyUris.length === 0) return `uri.eq.${filedUnderLegacy}`;
  const { data: ownPost } = await supabaseServerClient
    .from("documents_in_publications")
    .select("document")
    .eq("publication", publicationUri)
    .in("document", rkeyUris)
    .limit(1);
  return ownPost?.length
    ? documentUriFilter(did, segment)
    : `uri.eq.${filedUnderLegacy}`;
});
