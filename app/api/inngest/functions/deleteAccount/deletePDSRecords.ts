import { AtUri } from "@atproto/syntax";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { pool } from "supabase/pool";
import { restoreOAuthSession } from "src/atproto-oauth";
import { AtpBaseClient } from "lexicons/api";
import { textArray } from "./sqlHelpers";
import type {
  AccountDeletionSnapshot,
  PdsDeletionResult,
  PdsTarget,
} from "./accountDeletionTypes";

async function agentFor(did: string) {
  let session = await restoreOAuthSession(did);
  if (!session.ok)
    throw new Error(`Can't act on their PDS: ${session.error.message}`);
  return new AtpBaseClient(session.value.fetchHandler.bind(session.value));
}

// Which of these publication and document uris belong to publications made in
// Leaflet (or are standalone posts published from Leaflet).
async function leafletManaged(
  publicationUris: string[],
  documentUris: string[],
): Promise<{ publications: Set<string>; documents: Set<string> }> {
  const client = await pool.connect();
  try {
    const db = drizzle(client);
    let { rows: pubs } = await db.execute<{ uri: string }>(sql`
      select p.uri from publications p
      where p.uri = any(${textArray(publicationUris)})
        and (p.draft_leaflet is not null
          or exists (select 1 from leaflets_in_publications l where l.publication = p.uri))
    `);
    let { rows: docs } = await db.execute<{ document: string }>(sql`
      select d.document from documents_in_publications d
      join publications p on p.uri = d.publication
      where d.document = any(${textArray(documentUris)})
        and (p.draft_leaflet is not null
          or exists (select 1 from leaflets_in_publications l where l.publication = p.uri))
      union select document from leaflets_to_documents
        where document = any(${textArray(documentUris)})
    `);
    return {
      publications: new Set(pubs.map((r) => r.uri)),
      documents: new Set(docs.map((r) => r.document)),
    };
  } finally {
    client.release();
  }
}

const STANDARD_COLLECTIONS = new Set([
  "site.standard.publication",
  "site.standard.document",
  "site.standard.graph.subscription",
  "site.standard.graph.recommend",
]);

type RepoRecord = { collection: string; uri: string; value: unknown };

const field = (value: unknown, key: string) => {
  let v = (value as Record<string, unknown> | null)?.[key];
  return typeof v === "string" ? v : undefined;
};

// Every pub.leaflet.* record in the repo. Of the site.standard records, only
// those tied to Leaflet — checked against our database, since the account may
// also have publications from other apps: its publication and document
// records for publications made in Leaflet, and its subscriptions and
// recommends of Leaflet publications and posts. Any other site.standard
// collection is left alone.
export async function listPdsTargets(
  snapshot: Pick<
    AccountDeletionSnapshot,
    "leafletPublications" | "leafletDocuments"
  > & { did: string },
): Promise<PdsTarget[]> {
  let { did } = snapshot;
  let agent = await agentFor(did);
  let { data: repo } = await agent.com.atproto.repo.describeRepo({ repo: did });
  let records: RepoRecord[] = [];
  for (let collection of repo.collections) {
    if (
      !collection.startsWith("pub.leaflet.") &&
      !STANDARD_COLLECTIONS.has(collection)
    )
      continue;
    let cursor: string | undefined;
    do {
      let { data } = await agent.com.atproto.repo.listRecords({
        repo: did,
        collection,
        limit: 100,
        cursor,
      });
      for (let r of data.records)
        records.push({ collection, uri: r.uri, value: r.value });
      cursor = data.records.length ? data.cursor : undefined;
    } while (cursor);
  }

  let referenced = await leafletManaged(
    records
      .filter((r) => r.collection === "site.standard.graph.subscription")
      .map((r) => field(r.value, "publication"))
      .filter((u): u is string => !!u),
    records
      .filter((r) => r.collection === "site.standard.graph.recommend")
      .map((r) => field(r.value, "document"))
      .filter((u): u is string => !!u),
  );
  let ownPubs = new Set(snapshot.leafletPublications);
  let ownDocs = new Set(snapshot.leafletDocuments);
  let isLeafletRecord = (r: RepoRecord) => {
    switch (r.collection) {
      case "site.standard.publication":
        return ownPubs.has(r.uri);
      case "site.standard.document": {
        let site = field(r.value, "site");
        return ownDocs.has(r.uri) || (!!site && ownPubs.has(site));
      }
      case "site.standard.graph.subscription": {
        let pub = field(r.value, "publication");
        return !!pub && referenced.publications.has(pub);
      }
      case "site.standard.graph.recommend": {
        let doc = field(r.value, "document");
        return !!doc && referenced.documents.has(doc);
      }
      default:
        return r.collection.startsWith("pub.leaflet.");
    }
  };
  return records.filter(isLeafletRecord).map((r) => ({
    collection: r.collection,
    rkey: new AtUri(r.uri).rkey,
    uri: r.uri,
  }));
}

export const APPLY_WRITES_LIMIT = 200;

// At most APPLY_WRITES_LIMIT targets. Safe to retry: applyWrites rejects a
// batch with a record that's already gone, and deleteRecord, which the batch
// falls back to, doesn't.
export async function deletePdsTargets(
  did: string,
  targets: PdsTarget[],
): Promise<PdsDeletionResult> {
  let agent = await agentFor(did);
  let result: PdsDeletionResult = { deleted: {}, failed: [] };
  let count = (collection: string) =>
    (result.deleted[collection] = (result.deleted[collection] ?? 0) + 1);
  try {
    await agent.com.atproto.repo.applyWrites({
      repo: did,
      writes: targets.map((t) => ({
        $type: "com.atproto.repo.applyWrites#delete",
        collection: t.collection,
        rkey: t.rkey,
      })),
    });
    for (let t of targets) count(t.collection);
  } catch {
    // One bad record fails the whole batch; go one at a time so the rest
    // still go and the failures are named.
    for (let t of targets) {
      try {
        await agent.com.atproto.repo.deleteRecord({
          repo: did,
          collection: t.collection,
          rkey: t.rkey,
        });
        count(t.collection);
      } catch (e) {
        result.failed.push({
          uri: t.uri,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }
  return result;
}

export function mergePdsResults(
  a: PdsDeletionResult,
  b: PdsDeletionResult,
): PdsDeletionResult {
  let deleted = { ...a.deleted };
  for (let [collection, n] of Object.entries(b.deleted))
    deleted[collection] = (deleted[collection] ?? 0) + n;
  return { deleted, failed: [...a.failed, ...b.failed] };
}
