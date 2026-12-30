import { AtUri } from "@atproto/syntax";
import type { AtpBaseClient } from "lexicons/api";
import type { Json } from "supabase/database.types";
import { supabaseServerClient } from "supabase/serverClient";
import { indexSubscription } from "src/subscriptions/indexSubscription";
import { replaceRecommendationRows } from "src/utils/writeRecommendations";
import { revalidateDocumentPaths } from "src/utils/revalidatePublication";
import { standardPublicationUri } from "src/utils/standardPublicationUri";
import { relinkRecord, type LinkRepair, type RepoRecord } from "./plan";

export type RepairOutcome = "repaired" | "deleted" | "skipped";

async function getRecord(
  agent: AtpBaseClient,
  uri: string,
): Promise<(RepoRecord & { cid?: string }) | null> {
  const { host: repo, collection, rkey } = new AtUri(uri);
  try {
    const { data } = await agent.com.atproto.repo.getRecord({
      repo,
      collection,
      rkey,
    });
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

// Writes one planned repair to the PDS, then brings our tables in line. The
// record is read again first and written with swapRecord, so an edit or
// unsubscribe made since the plan (or mid-write) is never overwritten; that
// also makes a retry after a lost response finish the job.
export async function applyLinkRepair(
  agent: AtpBaseClient,
  repair: LinkRepair,
): Promise<RepairOutcome> {
  const { host: repo, collection, rkey } = new AtUri(repair.uri);
  const current = await getRecord(agent, repair.uri);

  if (repair.action === "delete") {
    const kept = await getRecord(agent, repair.keep);
    if (kept?.value.publication !== repair.publication) return "skipped";
    if (current) {
      if (
        standardPublicationUri(String(current.value.publication)) !==
        repair.publication
      )
        return "skipped";
      await agent.com.atproto.repo.deleteRecord({
        repo,
        collection,
        rkey,
        swapRecord: current.cid,
      });
    }
    // The one row for this subscription may name the record just deleted.
    await syncSubscription(kept);
    check(
      await supabaseServerClient
        .from("publication_subscriptions")
        .delete()
        .eq("uri", repair.uri),
    );
    return "deleted";
  }

  if (!current) return "skipped";
  const relinked = relinkRecord(current, repair.links);
  if (relinked)
    await agent.com.atproto.repo.putRecord({
      repo,
      collection,
      rkey,
      record: relinked,
      swapRecord: current.cid,
      validate: false,
    });
  const record = { uri: repair.uri, value: relinked ?? current.value };

  switch (collection) {
    case "site.standard.graph.subscription":
      await syncSubscription(record);
      break;
    case "site.standard.document":
      await syncDocument(record, repair.links);
      break;
    case "pub.leaflet.graph.recommendations":
      await replaceRecommendationRows(
        record.uri,
        record.value.publication as string,
        record.value.recommendations as string[],
      );
  }
  return "repaired";
}

function check(result: { error: { message: string } | null }) {
  if (result.error) throw new Error(result.error.message);
}

async function syncSubscription(record: RepoRecord) {
  await indexSubscription(supabaseServerClient, {
    uri: record.uri,
    did: new AtUri(record.uri).host,
    publication: record.value.publication as string,
    record: record.value as Json,
  });
}

// Only the publication link moves: documents.data can hold more than the PDS
// record does (a gated post's full content, inflated blob pages).
async function syncDocument(record: RepoRecord, links: Record<string, string>) {
  const site = record.value.site as string;
  const legacySite = Object.keys(links).find((from) => links[from] === site);
  if (!legacySite) return;

  const [document, membership] = await Promise.all([
    supabaseServerClient
      .from("documents")
      .select("data")
      .eq("uri", record.uri)
      .maybeSingle(),
    supabaseServerClient
      .from("documents_in_publications")
      .select("members_only")
      .eq("document", record.uri)
      .eq("publication", legacySite)
      .maybeSingle(),
  ]);
  check(document);
  check(membership);

  const data = document.data?.data as Record<string, Json> | undefined;
  if (data?.site === legacySite)
    check(
      await supabaseServerClient
        .from("documents")
        .update({ data: { ...data, site } })
        .eq("uri", record.uri),
    );
  if (membership.data) {
    check(
      await supabaseServerClient.from("documents_in_publications").upsert({
        document: record.uri,
        publication: site,
        members_only: membership.data.members_only,
      }),
    );
    check(
      await supabaseServerClient
        .from("documents_in_publications")
        .delete()
        .eq("document", record.uri)
        .eq("publication", legacySite),
    );
  }
  // The draft publishes to the publication it's linked to, so leaving it behind
  // would undo this on the next update.
  check(
    await supabaseServerClient
      .from("leaflets_in_publications")
      .update({ publication: site })
      .eq("doc", record.uri)
      .eq("publication", legacySite),
  );
  await revalidateDocumentPaths(record.uri);
}
