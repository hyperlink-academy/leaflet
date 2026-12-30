import { randomUUID } from "node:crypto";
import { AtUri } from "@atproto/syntax";
import { and, eq, inArray, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import {
  documents,
  documents_in_publications,
  identities,
  publication_recommendations,
  publication_subscriptions,
  publications,
} from "drizzle/schema";
import type { AtpBaseClient } from "lexicons/api";
import { ids } from "lexicons/api/lexicons";
import { Pool } from "pg";
import {
  addPendingLinkRepair,
  clearPendingLinkRepair,
  setNeedsStandardSiteMigration,
} from "src/utils/identityMetadata";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { applyLinkRepair } from "./apply";

vi.mock("supabase/serverClient", () => ({ supabaseServerClient: {} }));
vi.mock("supabase/pool", () => ({ pool: {} }));

const TEST_DB_URL =
  process.env.TEST_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const pool = new Pool({ connectionString: TEST_DB_URL, max: 5 });
const db = drizzle(pool);
const dbAvailable = await pool
  .query(
    "select 1 from information_schema.columns where table_name = 'documents_in_publications' and column_name = 'members_only'",
  )
  .then((r) => r.rowCount === 1)
  .catch(() => false);
if (!dbAvailable) {
  if (process.env.CI)
    throw new Error(`Needs a migrated database at ${TEST_DB_URL}`);
  console.warn(`Skipping link repair tests: no database at ${TEST_DB_URL}`);
}

// A repo with the swap checks a PDS makes.
class FakeRepo {
  records = new Map<string, { cid: string; value: any }>();
  commit = 0;
  failWrites = false;
  omitCid = false;

  put(uri: string, value: any) {
    this.commit++;
    this.records.set(uri, { cid: `cid${this.commit}`, value });
  }
  latestCommit = async () => {
    const commit = String(this.commit);
    return commit;
  };
  private check(uri: string, swapRecord?: string, swapCommit?: string) {
    if (this.failWrites) throw new Error("PDS down");
    if (
      (swapRecord && this.records.get(uri)?.cid !== swapRecord) ||
      (swapCommit && swapCommit !== String(this.commit))
    )
      throw new Error("InvalidSwap");
  }
  agent = {
    com: {
      atproto: {
        repo: {
          getRecord: async (p: any) => {
            const uri = AtUri.make(p.repo, p.collection, p.rkey).toString();
            const record = this.records.get(uri);
            if (!record)
              throw Object.assign(new Error(), { error: "RecordNotFound" });
            return {
              data: {
                uri,
                value: record.value,
                cid: this.omitCid ? undefined : record.cid,
              },
            };
          },
          putRecord: async (p: any) => {
            const uri = AtUri.make(p.repo, p.collection, p.rkey).toString();
            this.check(uri, p.swapRecord, p.swapCommit);
            this.put(uri, p.record);
          },
          deleteRecord: async (p: any) => {
            const uri = AtUri.make(p.repo, p.collection, p.rkey).toString();
            this.check(uri, p.swapRecord, p.swapCommit);
            this.commit++;
            this.records.delete(uri);
          },
        },
      },
    },
  } as unknown as AtpBaseClient;
}

const RUN = randomUUID().slice(0, 8);
let n = 0;
let did: string, LEGACY: string, STANDARD: string;
let repo: FakeRepo;
const sub = (rkey: string) =>
  `at://${did}/site.standard.graph.subscription/${rkey}`;
const run = (repair: Parameters<typeof applyLinkRepair>[1]) =>
  applyLinkRepair(
    { agent: repo.agent, db, latestCommit: repo.latestCommit },
    repair,
  );
const update = (uri: string) =>
  run({ action: "update", uri, links: { [LEGACY]: STANDARD } });
const dedupe = () =>
  run({
    action: "delete",
    uri: sub("old"),
    legacy: LEGACY,
    publication: STANDARD,
    keep: sub("new"),
  });
const subscribeRow = (rkey: string, publication: string) =>
  db.insert(publication_subscriptions).values({
    uri: sub(rkey),
    identity: did,
    publication,
    record: { publication },
  });
const subscriptionRows = () =>
  db
    .select({
      uri: publication_subscriptions.uri,
      publication: publication_subscriptions.publication,
    })
    .from(publication_subscriptions)
    .where(eq(publication_subscriptions.identity, did));

describe.skipIf(!dbAvailable)("applying link repairs", () => {
  beforeEach(async () => {
    did = `did:plc:linkrepair${RUN}${n++}`;
    LEGACY = `at://${did}/pub.leaflet.publication/p`;
    STANDARD = `at://${did}/site.standard.publication/p`;
    repo = new FakeRepo();
    await db.insert(identities).values({ atp_did: did });
    await db.insert(publications).values(
      [LEGACY, STANDARD].map((uri) => ({
        uri,
        name: "p",
        identity_did: did,
      })),
    );
  });
  afterAll(async () => {
    await db.delete(documents).where(like(documents.uri, `%linkrepair${RUN}%`));
    await db
      .delete(identities)
      .where(like(identities.atp_did, `%linkrepair${RUN}%`));
    await pool.end();
  });

  test("moves a subscription's row and record", async () => {
    repo.put(sub("a"), { publication: LEGACY });
    await subscribeRow("a", LEGACY);
    expect(await update(sub("a"))).toBe("repaired");
    expect(await subscriptionRows()).toEqual([
      { uri: sub("a"), publication: STANDARD },
    ]);
    expect(repo.records.get(sub("a"))?.value.publication).toBe(STANDARD);
    expect(await update(sub("a"))).toBe("changed");
  });

  test("leaves the record of a canceled subscription alone", async () => {
    repo.put(sub("old"), { publication: LEGACY });
    expect(await update(sub("old"))).toBe("not_subscribed");
    repo.put(sub("new"), { publication: STANDARD });
    expect(await dedupe()).toBe("not_subscribed");
    expect(repo.records.get(sub("old"))?.value.publication).toBe(LEGACY);
    expect(await subscriptionRows()).toEqual([]);
  });

  test.each([
    ["the duplicate", ["old"]],
    ["the kept record", ["new"]],
    ["both records", ["old", "new"]],
  ])("deletes a duplicate when %s had the row", async (_, rkeys) => {
    repo.put(sub("old"), { publication: LEGACY });
    repo.put(sub("new"), { publication: STANDARD });
    for (const rkey of rkeys)
      await subscribeRow(rkey, rkey === "old" ? LEGACY : STANDARD);
    expect(await dedupe()).toBe("deleted");
    expect([...repo.records.keys()]).toEqual([sub("new")]);
    expect(await subscriptionRows()).toEqual([
      { uri: sub("new"), publication: STANDARD },
    ]);
  });

  test("keeps a duplicate that was edited since the plan", async () => {
    repo.put(sub("old"), {
      publication: "at://did:plc:x/pub.leaflet.publication/q",
    });
    repo.put(sub("new"), { publication: STANDARD });
    await subscribeRow("new", STANDARD);
    expect(await dedupe()).toBe("changed");
    expect(repo.records.size).toBe(2);
  });

  test("keeps a duplicate when the kept record goes mid-repair", async () => {
    repo.put(sub("old"), { publication: LEGACY });
    repo.put(sub("new"), { publication: STANDARD });
    await subscribeRow("new", STANDARD);
    const { agent } = repo;
    const deleteRecord = agent.com.atproto.repo.deleteRecord;
    agent.com.atproto.repo.deleteRecord = (async (p: any) => {
      repo.commit++;
      repo.records.delete(sub("new"));
      return deleteRecord(p);
    }) as unknown as typeof deleteRecord;
    await expect(dedupe()).rejects.toThrow("InvalidSwap");
    expect([...repo.records.keys()]).toEqual([sub("old")]);
  });

  test("won't write without a cid to guard with", async () => {
    repo.put(sub("a"), { publication: LEGACY });
    await subscribeRow("a", LEGACY);
    repo.omitCid = true;
    await expect(update(sub("a"))).rejects.toThrow("no cid");
    expect(repo.records.get(sub("a"))?.value.publication).toBe(LEGACY);
  });

  describe("posts", () => {
    const uri = () => `at://${did}/site.standard.document/d`;
    const seed = async (members_only: boolean, blocks: unknown[] = []) => {
      repo.put(uri(), { site: LEGACY, title: "t", content: { pages: [] } });
      await db.insert(documents).values({
        uri: uri(),
        data: { site: LEGACY, title: "t", content: { pages: [{ blocks }] } },
      });
      await db
        .insert(documents_in_publications)
        .values({ document: uri(), publication: LEGACY, members_only });
    };
    const memberships = () =>
      db
        .select({
          publication: documents_in_publications.publication,
          members_only: documents_in_publications.members_only,
        })
        .from(documents_in_publications)
        .where(eq(documents_in_publications.document, uri()));

    test.each([true, false])("keep members_only = %s", async (gated) => {
      await seed(gated);
      expect(await update(uri())).toBe("repaired");
      expect(await memberships()).toEqual([
        { publication: STANDARD, members_only: gated },
      ]);
    });

    test("are gated when only their content says so", async () => {
      await seed(false, [
        { block: { $type: ids.PubLeafletBlocksMembersOnlyDelimiter } },
      ]);
      await update(uri());
      expect(await memberships()).toEqual([
        { publication: STANDARD, members_only: true },
      ]);
    });

    test("keep the full content we store, and finish after a failed write", async () => {
      await seed(true, [{ block: { full: true } }]);
      repo.failWrites = true;
      await expect(update(uri())).rejects.toThrow("PDS down");
      expect(repo.records.get(uri())?.value.site).toBe(LEGACY);
      repo.failWrites = false;
      expect(await update(uri())).toBe("repaired");
      const [row] = await db
        .select({ data: documents.data })
        .from(documents)
        .where(eq(documents.uri, uri()));
      expect(row.data).toEqual({
        site: STANDARD,
        title: "t",
        content: { pages: [{ blocks: [{ block: { full: true } }] }] },
      });
      expect(await memberships()).toEqual([
        { publication: STANDARD, members_only: true },
      ]);
    });

    test("we have no copy of are left alone", async () => {
      repo.put(uri(), { site: LEGACY });
      expect(await update(uri())).toBe("not_indexed");
      expect(repo.records.get(uri())?.value.site).toBe(LEGACY);
    });
  });

  test("moves recommendations", async () => {
    const uri = `at://${did}/pub.leaflet.graph.recommendations/p`;
    const other = "at://did:plc:x/site.standard.publication/q";
    repo.put(uri, { publication: LEGACY, recommendations: [other] });
    await db.insert(publication_recommendations).values({
      uri,
      publication: LEGACY,
      recommendation: other,
      sort_order: 0,
    });
    expect(await update(uri)).toBe("repaired");
    const rows = await db
      .select()
      .from(publication_recommendations)
      .where(
        and(
          eq(publication_recommendations.uri, uri),
          inArray(publication_recommendations.publication, [LEGACY, STANDARD]),
        ),
      );
    expect(rows).toMatchObject([
      { publication: STANDARD, recommendation: other },
    ]);
  });

  test("keeps concurrent metadata changes apart", async () => {
    await Promise.all([
      setNeedsStandardSiteMigration(db, did, true),
      addPendingLinkRepair(db, did, ["a"]),
      addPendingLinkRepair(db, did, ["b"]),
    ]);
    await clearPendingLinkRepair(db, did, ["a"]);
    const metadata = async () =>
      (
        await db
          .select({ metadata: identities.metadata })
          .from(identities)
          .where(eq(identities.atp_did, did))
      )[0].metadata;
    expect(await metadata()).toEqual({
      needsStandardSiteMigration: true,
      publicationLinkRepair: ["b"],
    });
    await clearPendingLinkRepair(db, did, undefined);
    await setNeedsStandardSiteMigration(db, did, false);
    expect(await metadata()).toBeNull();
    expect(await addPendingLinkRepair(db, "did:plc:nobody", ["a"])).toBe(false);
  });
});
