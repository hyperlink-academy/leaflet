import { AtUri } from "@atproto/syntax";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  type AtpBaseClient,
  PubLeafletGraphRecommendations,
  SiteStandardDocument,
  SiteStandardGraphSubscription,
} from "lexicons/api";
import {
  deleteRecommendationRows,
  replaceRecommendationRows,
} from "src/utils/writeRecommendations";
import {
  namesOwnPublication,
  relinkRecord,
  type LinkRepair,
  type RepoRecord,
} from "./plan";
import {
  dropSubscriptionRows,
  moveDocumentRows,
  moveSubscriptionRow,
  pairSubscriptionRows,
  removeDocumentMembership,
} from "./tables";

export type RepairOutcome =
  | "repaired"
  | "deleted"
  // Gone or edited since the plan.
  | "changed"
  // No subscription row on our side: most likely an unsubscribe that couldn't
  // reach the PDS. Left alone, see ./tables.
  | "not_subscribed"
  // A post we have no copy of.
  | "not_indexed"
  // A record the appview wouldn't index.
  | "invalid";

export type RepairContext = {
  agent: AtpBaseClient;
  db: NodePgDatabase;
  // The repo's head commit, for guarding a write on more than one record.
  latestCommit: () => Promise<string>;
};

async function getRecord(
  agent: AtpBaseClient,
  uri: string,
): Promise<(RepoRecord & { cid: string }) | null> {
  const { host: repo, collection, rkey } = new AtUri(uri);
  try {
    const { data } = await agent.com.atproto.repo.getRecord({
      repo,
      collection,
      rkey,
    });
    // Without a cid to swap against, a write couldn't be guarded.
    if (!data.cid) throw new Error(`PDS returned no cid for ${uri}`);
    return { uri, cid: data.cid, value: data.value as RepoRecord["value"] };
  } catch (e) {
    const { error, message } = e as { error?: string; message?: string };
    // Older PDS releases name this error InvalidRequest.
    if (
      error === "RecordNotFound" ||
      /could not locate record/i.test(message ?? "")
    )
      return null;
    throw e;
  }
}

// Makes one planned repair: our tables first (see ./tables), then the PDS.
// Records are read again here and written only if unchanged since, so an edit
// or deletion made after the plan wins. Safe to retry at any point.
export async function applyLinkRepair(
  ctx: RepairContext,
  repair: LinkRepair,
): Promise<RepairOutcome> {
  return repair.action === "delete"
    ? deleteDuplicate(ctx, repair)
    : updateLinks(ctx, repair);
}

async function deleteDuplicate(
  { agent, db, latestCommit }: RepairContext,
  repair: Extract<LinkRepair, { action: "delete" }>,
): Promise<RepairOutcome> {
  const { host: repo, collection, rkey } = new AtUri(repair.uri);
  // Read before the records: swapCommit then fails the delete if either of
  // them has changed since.
  const swapCommit = await latestCommit();
  const [duplicate, kept] = await Promise.all([
    getRecord(agent, repair.uri),
    getRecord(agent, repair.keep),
  ]);
  if (
    !duplicate ||
    !kept ||
    kept.value.publication !== repair.publication ||
    duplicate.value.publication !== repair.legacy
  ) {
    const namesIt = (record: RepoRecord | null) =>
      record?.value.publication === repair.publication ||
      record?.value.publication === repair.legacy;
    await dropSubscriptionRows(db, {
      did: repo,
      publication: repair.publication,
      gone: [
        ...(namesIt(duplicate) ? [] : [repair.uri]),
        ...(namesIt(kept) ? [] : [repair.keep]),
      ],
    });
    return "changed";
  }
  if (!isIndexable(duplicate) || !isIndexable(kept)) return "invalid";

  const subscribed = await pairSubscriptionRows(db, {
    did: repo,
    duplicate: repair.uri,
    legacy: repair.legacy,
    keep: repair.keep,
    publication: repair.publication,
  });
  if (!subscribed) return "not_subscribed";
  await agent.com.atproto.repo.deleteRecord({
    repo,
    collection,
    rkey,
    swapRecord: duplicate.cid,
    swapCommit,
  });
  await dropSubscriptionRows(db, {
    did: repo,
    publication: repair.publication,
    gone: [repair.uri],
  });
  return "deleted";
}

async function updateLinks(
  { agent, db }: RepairContext,
  repair: Extract<LinkRepair, { action: "update" }>,
): Promise<RepairOutcome> {
  const { host: repo, collection, rkey } = new AtUri(repair.uri);
  const current = await getRecord(agent, repair.uri);
  const relinked = current && relinkRecord(current, repair.links);
  if (!current || !relinked) {
    await matchRowsToRecord(db, repair, current);
    return "changed";
  }
  if (!isIndexable({ uri: repair.uri, value: relinked })) return "invalid";

  switch (collection) {
    case "site.standard.graph.subscription": {
      const subscribed = await moveSubscriptionRow(db, {
        did: repo,
        uri: repair.uri,
        publication: relinked.publication as string,
      });
      if (!subscribed) return "not_subscribed";
      break;
    }
    case "site.standard.document": {
      const result = await moveDocumentRows(db, {
        uri: repair.uri,
        legacySite: current.value.site as string,
      });
      if (result !== "moved") return result;
      break;
    }
    case "pub.leaflet.graph.recommendations":
      await replaceRecommendationRows(
        db,
        repair.uri,
        relinked.publication as string,
        relinked.recommendations as string[],
      );
  }

  await agent.com.atproto.repo.putRecord({
    repo,
    collection,
    rkey,
    record: relinked,
    swapRecord: current.cid,
    validate: false,
  });
  return "repaired";
}

// For a record edited or deleted while it was being repaired: an earlier attempt
// can have written our rows after the appview had already handled the change.
async function matchRowsToRecord(
  db: NodePgDatabase,
  { uri, links }: Extract<LinkRepair, { action: "update" }>,
  record: RepoRecord | null,
): Promise<void> {
  switch (new AtUri(uri).collection) {
    case "site.standard.document":
      // A deleted post's memberships go with its documents row.
      if (!record) break;
      for (const publication of Object.values(links))
        if (record.value.site !== publication)
          await removeDocumentMembership(db, { uri, publication });
      break;
    case "pub.leaflet.graph.recommendations": {
      if (!record) {
        await deleteRecommendationRows(db, uri);
        break;
      }
      if (!isIndexable(record)) break;
      const { publication, recommendations } = record.value;
      await replaceRecommendationRows(
        db,
        uri,
        publication as string,
        [...new Set(recommendations as string[])].filter(
          (r) => r !== publication,
        ),
      );
    }
  }
}

// Whether the appview would index the record. Our rows mustn't say more than
// it would.
function isIndexable(record: RepoRecord): boolean {
  if (!namesOwnPublication(record)) return false;
  const { value } = record;
  switch (new AtUri(record.uri).collection) {
    case "site.standard.graph.subscription":
      return SiteStandardGraphSubscription.validateRecord(value).success;
    case "site.standard.document":
      return SiteStandardDocument.validateRecord(value).success;
    case "pub.leaflet.graph.recommendations":
      return PubLeafletGraphRecommendations.validateRecord(value).success;
    default:
      return false;
  }
}
