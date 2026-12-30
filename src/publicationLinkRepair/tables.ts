import { and, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  documents,
  documents_in_publications,
  leaflets_in_publications,
  publication_subscriptions,
} from "drizzle/schema";
import { pageHasMembersDelimiter } from "src/membership";
import { publicationUriVariants } from "src/utils/publicationUriVariants";
import { standardPublicationUri } from "src/utils/standardPublicationUri";

// Our side of each repair, one transaction apiece. These run before the PDS
// write: the plan is made from PDS records, so a repair that fails in between
// still shows up in the next plan, and the appview finds our rows already in
// place when the write reaches it.

type Tx = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

// An unsubscribe deletes our row but can leave the PDS record behind (its
// session may be dead), so the row is what says someone is subscribed. A
// record without one must not be rewritten: the appview would index the write
// as a new subscription.
function lockSubscriptionRows(tx: Tx, did: string, publication: string) {
  return tx
    .select({
      uri: publication_subscriptions.uri,
      publication: publication_subscriptions.publication,
      created_at: publication_subscriptions.created_at,
    })
    .from(publication_subscriptions)
    .where(
      and(
        eq(publication_subscriptions.identity, did),
        inArray(
          publication_subscriptions.publication,
          publicationUriVariants(publication),
        ),
      ),
    )
    .for("update");
}

// Resolves to false when the account isn't subscribed.
export function moveSubscriptionRow(
  db: NodePgDatabase,
  args: { did: string; uri: string; publication: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await lockSubscriptionRows(tx, args.did, args.publication);
    if (rows.length === 0) return false;
    if (!rows.some((r) => r.publication === args.publication))
      await tx
        .update(publication_subscriptions)
        .set({
          publication: args.publication,
          record: { publication: args.publication },
        })
        .where(eq(publication_subscriptions.uri, args.uri));
    return true;
  });
}

// Gives a duplicate and the record it duplicates a row each, under the uri each
// names, so that whichever of them goes the other's row remains. Resolves to
// false when the account isn't subscribed.
export function pairSubscriptionRows(
  db: NodePgDatabase,
  args: {
    did: string;
    duplicate: string;
    legacy: string;
    keep: string;
    publication: string;
  },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await lockSubscriptionRows(tx, args.did, args.publication);
    if (rows.length === 0) return false;
    const uris = [args.duplicate, args.keep];
    if (rows.length === 2 && rows.every((r) => uris.includes(r.uri)))
      return true;

    const created_at = rows.map((r) => r.created_at).sort()[0];
    await tx.delete(publication_subscriptions).where(
      inArray(
        publication_subscriptions.uri,
        rows.map((r) => r.uri),
      ),
    );
    await tx.insert(publication_subscriptions).values(
      [
        { uri: args.duplicate, publication: args.legacy },
        { uri: args.keep, publication: args.publication },
      ].map(({ uri, publication }) => ({
        uri,
        publication,
        identity: args.did,
        created_at,
        record: { publication },
      })),
    );
    return true;
  });
}

// Drops the rows of records that no longer name the publication, and files
// what's left under its migrated uri. For after the duplicate is deleted, and
// for when either record turns out to have changed: the appview may have
// handled that change before `pairSubscriptionRows` ran.
export function dropSubscriptionRows(
  db: NodePgDatabase,
  args: { did: string; publication: string; gone: string[] },
): Promise<void> {
  return db.transaction(async (tx) => {
    const rows = await lockSubscriptionRows(tx, args.did, args.publication);
    const left = rows.filter((r) => !args.gone.includes(r.uri));
    if (left.length < rows.length)
      await tx.delete(publication_subscriptions).where(
        inArray(
          publication_subscriptions.uri,
          rows.filter((r) => !left.includes(r)).map((r) => r.uri),
        ),
      );
    if (left.length === 1 && left[0].publication !== args.publication)
      await tx
        .update(publication_subscriptions)
        .set({ publication: args.publication })
        .where(eq(publication_subscriptions.uri, left[0].uri));
  });
}

// Moves a post between a publication's two uris. "changed" means our side
// already has it somewhere else: the author moved it after its PDS record was
// read.
export function moveDocumentRows(
  db: NodePgDatabase,
  args: { uri: string; legacySite: string },
): Promise<"moved" | "changed" | "not_indexed"> {
  const site = standardPublicationUri(args.legacySite);
  return db.transaction(async (tx) => {
    const [document] = await tx
      .select({ data: documents.data })
      .from(documents)
      .where(eq(documents.uri, args.uri))
      .for("update");
    if (!document) return "not_indexed";
    const { site: currentSite, content } = document.data as {
      site?: unknown;
      content?: { pages?: unknown[] };
    };
    const memberships = await tx
      .select({
        publication: documents_in_publications.publication,
        members_only: documents_in_publications.members_only,
      })
      .from(documents_in_publications)
      .where(eq(documents_in_publications.document, args.uri))
      .for("update");
    // The appview updates only the membership of gated and blob-paged posts, so
    // either of the two can be the one that knows.
    const uris: unknown[] = [args.legacySite, site];
    if (
      !uris.includes(currentSite) ||
      memberships.some((m) => !uris.includes(m.publication))
    )
      return "changed";

    // documents.data holds more than the PDS record does (a gated post's full
    // content, inflated blob pages), so only the link in it changes.
    await tx
      .update(documents)
      .set({
        data: sql`jsonb_set(${documents.data}, '{site}', to_jsonb(${site}::text))`,
      })
      .where(
        and(
          eq(documents.uri, args.uri),
          sql`${documents.data}->>'site' = ${args.legacySite}`,
        ),
      );

    // Listings only truncate a gated post whose membership row says it's
    // gated, so the flag has to come across, and errs towards gated.
    const members_only =
      memberships.some((m) => m.members_only) ||
      pageHasMembersDelimiter(content?.pages?.[0]);
    await tx
      .insert(documents_in_publications)
      .values({ document: args.uri, publication: site, members_only })
      .onConflictDoUpdate({
        target: [
          documents_in_publications.publication,
          documents_in_publications.document,
        ],
        set: { members_only },
      });
    await tx
      .delete(documents_in_publications)
      .where(
        and(
          eq(documents_in_publications.document, args.uri),
          eq(documents_in_publications.publication, args.legacySite),
        ),
      );

    // A draft publishes to the publication it's linked to, so leaving it
    // behind would undo this on the post's next update.
    await tx
      .update(leaflets_in_publications)
      .set({ publication: site })
      .where(
        and(
          eq(leaflets_in_publications.doc, args.uri),
          eq(leaflets_in_publications.publication, args.legacySite),
          sql`not exists (
            select 1 from leaflets_in_publications other
            where other.publication = ${site}
              and other.leaflet = ${leaflets_in_publications.leaflet}
          )`,
        ),
      );
    return "moved";
  });
}

// Takes a post out of a publication its PDS record no longer names.
export async function removeDocumentMembership(
  db: NodePgDatabase,
  args: { uri: string; publication: string },
): Promise<void> {
  await db
    .delete(documents_in_publications)
    .where(
      and(
        eq(documents_in_publications.document, args.uri),
        eq(documents_in_publications.publication, args.publication),
      ),
    );
}
