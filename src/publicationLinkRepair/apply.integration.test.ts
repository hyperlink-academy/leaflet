import { randomUUID } from "node:crypto";
import { AtUri } from "@atproto/syntax";
import { and, eq, inArray, like, ne } from "drizzle-orm";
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
import { standardPublicationUri } from "src/utils/standardPublicationUri";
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
    this.records.set(uri, {
      cid: `cid${this.commit}`,
      value: { $type: new AtUri(uri).collection, ...value },
    });
  }
  latestCommit = async () => {
    const commit = String(this.commit);
    return commit;
  };
  // Runs once, after the repair's own reads and database work.
  beforeWrite: (() => unknown) | null = null;
  private async check(uri: string, swapRecord?: string, swapCommit?: string) {
    const hook = this.beforeWrite;
    this.beforeWrite = null;
    await hook?.();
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
            await this.check(uri, p.swapRecord, p.swapCommit);
            this.put(uri, p.record);
          },
          deleteRecord: async (p: any) => {
            const uri = AtUri.make(p.repo, p.collection, p.rkey).toString();
            await this.check(uri, p.swapRecord, p.swapCommit);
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

  describe("when the kept record goes mid-repair", () => {
    const deleteKept = async (indexed: boolean) => {
      repo.commit++;
      repo.records.delete(sub("new"));
      if (indexed)
        await db
          .delete(publication_subscriptions)
          .where(eq(publication_subscriptions.uri, sub("new")));
    };
    beforeEach(async () => {
      repo.put(sub("old"), { publication: LEGACY });
      repo.put(sub("new"), { publication: STANDARD });
    });

    test.each([true, false])(
      "the duplicate and its row survive (deletion indexed: %s)",
      async (indexed) => {
        await subscribeRow("new", STANDARD);
        repo.beforeWrite = () => deleteKept(indexed);
        await expect(dedupe()).rejects.toThrow("InvalidSwap");
        expect([...repo.records.keys()]).toEqual([sub("old")]);
        expect(await dedupe()).toBe("changed");
        expect(await subscriptionRows()).toEqual([
          { uri: sub("old"), publication: STANDARD },
        ]);
        expect(await update(sub("old"))).toBe("repaired");
      },
    );

    test("no row is left for it if the appview had already dropped it", async () => {
      await subscribeRow("old", STANDARD);
      repo.beforeWrite = () => deleteKept(false);
      await expect(dedupe()).rejects.toThrow("InvalidSwap");
      expect(await subscriptionRows()).toHaveLength(2);
      expect(await dedupe()).toBe("changed");
      expect(await subscriptionRows()).toEqual([
        { uri: sub("old"), publication: STANDARD },
      ]);
    });

    test("an unsubscribe of both stays unsubscribed", async () => {
      await subscribeRow("new", STANDARD);
      repo.beforeWrite = async () => {
        await deleteKept(false);
        await db
          .delete(publication_subscriptions)
          .where(eq(publication_subscriptions.identity, did));
      };
      await expect(dedupe()).rejects.toThrow("InvalidSwap");
      expect(await dedupe()).toBe("changed");
      expect(await subscriptionRows()).toEqual([]);
    });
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
    const post = { title: "t", publishedAt: "2026-01-01T00:00:00.000Z" };
    const seed = async (members_only: boolean, blocks: unknown[] = []) => {
      repo.put(uri(), { ...post, site: LEGACY });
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
      repo.put(uri(), { ...post, site: LEGACY });
      expect(await update(uri())).toBe("not_indexed");
      expect(repo.records.get(uri())?.value.site).toBe(LEGACY);
    });

    describe("moved to another publication mid-repair", () => {
      const elsewhere = () => `at://${did}/site.standard.publication/q`;
      const editRecord = () => repo.put(uri(), { ...post, site: elsewhere() });
      const indexEdit = async (withData: boolean) => {
        if (withData)
          await db
            .update(documents)
            .set({ data: { ...post, site: elsewhere() } })
            .where(eq(documents.uri, uri()));
        await db
          .insert(documents_in_publications)
          .values({ document: uri(), publication: elsewhere() });
        await db
          .delete(documents_in_publications)
          .where(
            and(
              eq(documents_in_publications.document, uri()),
              ne(documents_in_publications.publication, elsewhere()),
            ),
          );
      };
      const settled = () => [{ publication: elsewhere(), members_only: false }];
      beforeEach(async () => {
        await seed(false);
        await db
          .insert(publications)
          .values({ uri: elsewhere(), name: "q", identity_did: did });
      });

      test.each([true, false])(
        "indexed before our rows change (post data updated: %s)",
        async (withData) => {
          await indexEdit(withData);
          expect(await update(uri())).toBe("changed");
          expect(await memberships()).toEqual(settled());
        },
      );

      test("indexed after our rows change", async () => {
        repo.beforeWrite = async () => {
          editRecord();
          await indexEdit(true);
        };
        await expect(update(uri())).rejects.toThrow("InvalidSwap");
        expect(await update(uri())).toBe("changed");
        expect(await memberships()).toEqual(settled());
      });

      test("a membership we added is taken back", async () => {
        repo.beforeWrite = editRecord;
        await expect(update(uri())).rejects.toThrow("InvalidSwap");
        await db
          .insert(documents_in_publications)
          .values({ document: uri(), publication: elsewhere() });
        expect(await update(uri())).toBe("changed");
        expect(await memberships()).toEqual(settled());
      });
    });

    test.each([true, false])(
      "deleted mid-repair leave no rows (deletion indexed first: %s)",
      async (indexedFirst) => {
        const removeDocument = () =>
          db.delete(documents).where(eq(documents.uri, uri()));
        await seed(true);
        if (indexedFirst) {
          await removeDocument();
          expect(await update(uri())).toBe("not_indexed");
        } else {
          repo.beforeWrite = async () => {
            repo.records.delete(uri());
            await removeDocument();
          };
          await expect(update(uri())).rejects.toThrow("InvalidSwap");
        }
        repo.records.delete(uri());
        expect(await update(uri())).toBe("changed");
        expect(await memberships()).toEqual([]);
      },
    );

    test("naming someone else's publication get no membership", async () => {
      const foreign = "at://did:plc:x/pub.leaflet.publication/p";
      repo.put(uri(), { ...post, site: foreign });
      await db
        .insert(documents)
        .values({ uri: uri(), data: { ...post, site: foreign } });
      expect(
        await run({
          action: "update",
          uri: uri(),
          links: { [foreign]: standardPublicationUri(foreign) },
        }),
      ).toBe("invalid");
      expect(await memberships()).toEqual([]);
    });

    test("the appview would reject are left alone", async () => {
      await seed(false);
      repo.put(uri(), { site: LEGACY });
      expect(await update(uri())).toBe("invalid");
      expect(await memberships()).toEqual([
        { publication: LEGACY, members_only: false },
      ]);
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

  describe("recommendations", () => {
    const uri = () => `at://${did}/pub.leaflet.graph.recommendations/p`;
    const [a, b] = ["a", "b"].map(
      (rkey) => `at://did:plc:x/site.standard.publication/${rkey}`,
    );
    const edges = () =>
      db
        .select({
          publication: publication_recommendations.publication,
          recommendation: publication_recommendations.recommendation,
        })
        .from(publication_recommendations)
        .where(eq(publication_recommendations.uri, uri()));

    test("match the newer record after an edit mid-repair", async () => {
      repo.put(uri(), { publication: LEGACY, recommendations: [a] });
      repo.beforeWrite = () =>
        repo.put(uri(), { publication: STANDARD, recommendations: [b] });
      await expect(update(uri())).rejects.toThrow("InvalidSwap");
      expect(await update(uri())).toBe("changed");
      expect(await edges()).toEqual([
        { publication: STANDARD, recommendation: b },
      ]);
    });

    test.each([true, false])(
      "deleted mid-repair leave no rows (deletion indexed first: %s)",
      async (indexedFirst) => {
        const removeRows = () =>
          db
            .delete(publication_recommendations)
            .where(eq(publication_recommendations.uri, uri()));
        repo.put(uri(), { publication: LEGACY, recommendations: [a] });
        await db.insert(publication_recommendations).values({
          uri: uri(),
          publication: LEGACY,
          recommendation: a,
          sort_order: 0,
        });
        if (indexedFirst) await removeRows();
        repo.beforeWrite = () => repo.records.delete(uri());
        await expect(update(uri())).rejects.toThrow("InvalidSwap");
        expect(await edges()).toHaveLength(1);
        if (!indexedFirst) await removeRows();
        expect(await update(uri())).toBe("changed");
        expect(await edges()).toEqual([]);
      },
    );

    test("made for someone else's publication are left alone", async () => {
      const foreign = "at://did:plc:x/site.standard.publication/p";
      repo.put(uri(), { publication: foreign, recommendations: [LEGACY] });
      expect(await update(uri())).toBe("invalid");
      expect(await edges()).toEqual([]);
    });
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
