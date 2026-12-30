import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "supabase/database.types";
import { deduplicateByUriOrdered } from "src/utils/deduplicateRecords";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";

export type WriterDocument = {
  uri: string;
  title: string;
  // Null for Looseleafs.
  publicationName: string | null;
};

type WriterDocumentRow = {
  uri: string;
  title: string | null;
  sort_date: string | null;
  documents_in_publications: {
    publications: { name: string; record: Json | null } | null;
  }[];
};

// Titles only: a document's `data` holds the whole post.
const columns =
  "uri, title:data->>title, sort_date, documents_in_publications(publications(name, record))" as const;

const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

// Published documents whose titles match, newest first: the ones in the
// writer's own repo, plus the ones in other people's publications that carry
// the writer on their byline.
export async function searchWriterDocuments(
  supabase: SupabaseClient<Database>,
  did: string,
  { query, limit }: { query: string; limit: number },
): Promise<WriterDocument[]> {
  const pattern = `%${escapeLike(query.trim())}%`;
  const [own, contributed] = await Promise.all([
    supabase
      .from("documents")
      .select(columns)
      .eq("identity_did", did)
      .ilike("data->>title", pattern)
      .order("sort_date", { ascending: false })
      .order("uri", { ascending: false })
      // A document can have a twin under the legacy namespace.
      .limit(limit * 2),
    supabase
      .from("leaflet_contributors")
      .select(
        `permission_tokens!inner(leaflets_in_publications!inner(documents!inner(${columns})))`,
      )
      .eq("contributor_did", did)
      .ilike(
        "permission_tokens.leaflets_in_publications.documents.data->>title",
        pattern,
      ),
  ]);
  if (own.error) throw own.error;
  if (contributed.error) throw contributed.error;

  const rows: WriterDocumentRow[] = [
    ...own.data,
    ...contributed.data.flatMap((row) =>
      row.permission_tokens.leaflets_in_publications.map((l) => l.documents),
    ),
  ];
  rows.sort(
    (a, b) =>
      Date.parse(b.sort_date ?? "") - Date.parse(a.sort_date ?? "") ||
      b.uri.localeCompare(a.uri),
  );
  return deduplicateByUriOrdered(rows)
    .flatMap((row) =>
      row.title
        ? [
            {
              uri: row.uri,
              title: row.title,
              publicationName: publicationName(row),
            },
          ]
        : [],
    )
    .slice(0, limit);
}

function publicationName(row: WriterDocumentRow) {
  const publication = row.documents_in_publications[0]?.publications;
  if (!publication) return null;
  return (
    normalizePublicationRecord(publication.record)?.name || publication.name
  );
}
