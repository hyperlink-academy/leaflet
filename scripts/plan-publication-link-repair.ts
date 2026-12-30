import { writeFileSync } from "node:fs";
import { AtpAgent, AtUri } from "@atproto/api";
import { IdResolver, MemoryCache } from "@atproto/identity";
import {
  legacyPublicationRefs,
  planLinkRepairs,
  REPAIRABLE_COLLECTIONS,
  type LinkRepair,
  type RepoRecord,
} from "src/publicationLinkRepair/plan";
import { readRepairableRecords } from "src/publicationLinkRepair/pds";
import { standardPublicationUri } from "src/utils/standardPublicationUri";

/**
 * Lists the repairs the user/repair-publication-links job may make, across the
 * network. Reads public PDS records only: no database, no session, no writes.
 * The job also checks our tables, and skips subscriptions and posts that
 * aren't in them.
 *
 *   npx tsx scripts/plan-publication-link-repair.ts [--dids=did:a,did:b] [--out=plan.json]
 *
 * The output's `dids` is the payload for a publications/repair-links event.
 */
const arg = (name: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];

const CONCURRENCY = 24;
const relay = new AtpAgent({ service: "https://relay1.us-east.bsky.network" });
const idResolver = new IdResolver({ didCache: new MemoryCache() });

async function mapConcurrent<T>(items: T[], fn: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let item = queue.pop(); item !== undefined; item = queue.pop())
        await fn(item);
    }),
  );
}

// Hundreds of small PDSs answer these; a dropped connection or 5xx is routine,
// while a 4xx is the server's answer.
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const status = (e as { status?: number }).status ?? 0;
      const final = status >= 400 && status < 500 && status !== 429;
      if (final || attempt === 4) throw e;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

function isMissing(e: unknown): boolean {
  const { error, message } = e as { error?: string; message?: string };
  return (
    /^(RecordNotFound|RepoNotFound|RepoDeactivated|RepoTakendown|RepoSuspended)$/.test(
      error ?? "",
    ) || /could not (find repo|locate record)/i.test(message ?? "")
  );
}

async function reposWith(collection: string): Promise<string[]> {
  const dids: string[] = [];
  let cursor: string | undefined;
  do {
    const { data } = await relay.com.atproto.sync.listReposByCollection({
      collection,
      limit: 1000,
      cursor,
    });
    dids.push(...data.repos.map((r) => r.did));
    cursor = data.repos.length > 0 ? data.cursor : undefined;
  } while (cursor);
  return dids;
}

async function hasStandardPublication(legacyUri: string): Promise<boolean> {
  const {
    host: repo,
    collection,
    rkey,
  } = new AtUri(standardPublicationUri(legacyUri));
  try {
    await withRetry(async () => {
      const { pds } = await idResolver.did.resolveAtprotoData(repo);
      await new AtpAgent({ service: pds }).com.atproto.repo.getRecord({
        repo,
        collection,
        rkey,
      });
    });
    return true;
  } catch (e) {
    if (isMissing(e)) return false;
    throw e;
  }
}

async function main() {
  // Posts can only name a publication in their own repo, so accounts without a
  // legacy publication needn't be searched for them.
  const accounts = arg("dids")?.split(",") ?? [
    ...new Set(
      (
        await Promise.all(
          [
            "site.standard.graph.subscription",
            "pub.leaflet.graph.recommendations",
            "pub.leaflet.publication",
          ].map(reposWith),
        )
      ).flat(),
    ),
  ];

  const linking = new Map<string, RepoRecord[]>();
  const unreadable: string[] = [];
  let gone = 0;
  await mapConcurrent(accounts, async (did) => {
    try {
      const records = await withRetry(async () => {
        const { pds } = await idResolver.did.resolveAtprotoData(did);
        return readRepairableRecords(did, pds);
      });
      if (legacyPublicationRefs(records).length > 0) linking.set(did, records);
    } catch (e) {
      if (isMissing(e)) gone++;
      else unreadable.push(did);
    }
  });

  const migrated = new Set<string>();
  const unresolved: string[] = [];
  await mapConcurrent(
    [...new Set([...linking.values()].flatMap(legacyPublicationRefs))],
    async (uri) => {
      try {
        if (await hasStandardPublication(uri)) migrated.add(uri);
      } catch {
        unresolved.push(uri);
      }
    },
  );

  const plans: Record<string, LinkRepair[]> = {};
  for (const [did, records] of linking) {
    const repairs = planLinkRepairs(records, migrated);
    if (repairs.length > 0) plans[did] = repairs;
  }

  const all = Object.values(plans).flat();
  console.log(
    `${accounts.length} accounts, ${gone} gone, ${unreadable.length} unreadable, ${unresolved.length} publications unreadable`,
  );
  console.log(`${Object.keys(plans).length} accounts need repair:`);
  for (const collection of REPAIRABLE_COLLECTIONS) {
    const repairs = all.filter(
      (r) => new AtUri(r.uri).collection === collection,
    );
    const deletes = repairs.filter((r) => r.action === "delete").length;
    console.log(
      `  ${collection}: ${repairs.length - deletes} updates, ${deletes} duplicate deletes`,
    );
  }
  const out = arg("out");
  if (out)
    writeFileSync(
      out,
      JSON.stringify(
        { dids: Object.keys(plans), plans, unreadable, unresolved },
        null,
        2,
      ),
    );
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
