import { AtUri } from "@atproto/syntax";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { AtpBaseClient } from "lexicons/api";
import { replaceRecommendationRows } from "src/utils/writeRecommendations";
import { relinkRecord, type LinkRepair, type RepoRecord } from "./plan";
import {
  mergeSubscriptionRows,
  moveDocumentRows,
  moveSubscriptionRow,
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
  | "not_indexed";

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
    kept?.value.publication !== repair.publication ||
    duplicate?.value.publication !== repair.legacy
  )
    return "changed";

  const subscribed = await mergeSubscriptionRows(db, {
    did: repo,
    duplicate: repair.uri,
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
  return "deleted";
}

async function updateLinks(
  { agent, db }: RepairContext,
  repair: Extract<LinkRepair, { action: "update" }>,
): Promise<RepairOutcome> {
  const { host: repo, collection, rkey } = new AtUri(repair.uri);
  const current = await getRecord(agent, repair.uri);
  const relinked = current && relinkRecord(current, repair.links);
  if (!current || !relinked) return "changed";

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
      const indexed = await moveDocumentRows(db, {
        uri: repair.uri,
        legacySite: current.value.site as string,
      });
      if (!indexed) return "not_indexed";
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
