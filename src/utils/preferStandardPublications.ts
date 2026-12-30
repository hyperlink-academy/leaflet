import { standardPublicationUri } from "src/utils/standardPublicationUri";

type FetchPublications<P> = (
  uris: string[],
) => PromiseLike<{ data: P[] | null; error?: { message: string } | null }>;

type DocumentWithPublications<P> = {
  documents_in_publications: { publications: P | null }[];
};

/**
 * Looks up the migrated site.standard row for every legacy publication in
 * `publications`, and returns a function that swaps one for the other. Rows
 * whose owner hasn't migrated come back unchanged. Only queries when there is a
 * legacy row to replace.
 */
export async function standardPublicationLookup<P extends { uri: string }>(
  publications: (P | null | undefined)[],
  fetchPublications: FetchPublications<P>,
): Promise<(publication: P) => P> {
  const uris = new Set<string>();
  for (const publication of publications) {
    if (!publication) continue;
    const standard = standardPublicationUri(publication.uri);
    if (standard !== publication.uri) uris.add(standard);
  }
  if (uris.size === 0) return (publication) => publication;

  const { data, error } = await fetchPublications([...uris]);
  if (error)
    console.error("[standardPublicationLookup] query error:", error.message);
  const byUri = new Map((data ?? []).map((row) => [row.uri, row]));
  return (publication) =>
    byUri.get(standardPublicationUri(publication.uri)) ?? publication;
}

/**
 * Posts can still be filed under the legacy row of a publication that has since
 * migrated. Points their embedded publication at the migrated one.
 */
export async function preferStandardPublications<
  P extends { uri: string },
  D extends DocumentWithPublications<P>,
>(
  documents: (D & DocumentWithPublications<P>)[],
  fetchPublications: FetchPublications<P>,
): Promise<D[]> {
  const prefer = await standardPublicationLookup(
    documents.flatMap((doc) =>
      doc.documents_in_publications.map((row) => row.publications),
    ),
    fetchPublications,
  );
  return documents.map((doc) => ({
    ...doc,
    documents_in_publications: doc.documents_in_publications.map((row) => ({
      ...row,
      publications: row.publications && prefer(row.publications),
    })),
  }));
}
