import { beforeEach, expect, test, vi } from "vitest";
import { restoreOAuthSession } from "src/atproto-oauth";
import { migrate_user_to_standard } from "./migrate_user_to_standard";

type Row = Record<string, any>;
const { db, pds, failing } = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, any>[]>,
  pds: { writes: [] as string[], reject: new Set<string>() },
  failing: new Set<string>(),
}));

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from(table: string) {
      const rows = (db[table] ??= []);
      const filters: ((r: Row) => boolean)[] = [];
      let apply = (matched: Row[]): unknown => matched;
      const query = {
        select: () => query,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), query),
        in: (c: string, v: unknown[]) => (
          filters.push((r) => v.includes(r[c])), query
        ),
        like: (c: string, v: string) => (
          filters.push((r) => r[c]?.startsWith(v.slice(0, -1))), query
        ),
        update: (patch: Row) => {
          apply = (matched) => matched.map((r) => Object.assign(r, patch));
          return query;
        },
        delete: () => {
          apply = (matched) =>
            matched.map((r) => rows.splice(rows.indexOf(r), 1));
          return query;
        },
        upsert: (row: Row) => {
          apply = () => {
            const existing = rows.find((r) =>
              row.uri
                ? r.uri === row.uri
                : r.document === row.document &&
                  r.publication === row.publication,
            );
            existing ? Object.assign(existing, row) : rows.push({ ...row });
          };
          return query;
        },
        then: (resolve: (v: unknown) => void) =>
          resolve(
            failing.has(table)
              ? { data: null, error: { message: `${table} is down` } }
              : {
                  data: structuredClone(
                    apply(rows.filter((r) => filters.every((f) => f(r)))),
                  ),
                  error: null,
                },
          ),
      };
      return query;
    },
  },
}));
vi.mock("src/atproto-oauth", () => ({ restoreOAuthSession: vi.fn() }));
vi.mock("src/utils/documentRecordForPDS", () => ({
  documentRecordForPDS: async (record: unknown) => record,
}));
vi.mock("lexicons/api", async (original) => ({
  ...(await original<object>()),
  AtpBaseClient: class {
    com = {
      atproto: {
        repo: {
          putRecord: async (r: Row) => {
            const uri = `at://${r.repo}/${r.collection}/${r.rkey}`;
            if (pds.reject.has(uri)) throw new Error("PDS said no");
            pds.writes.push(uri);
            return { data: { uri } };
          },
        },
      },
    };
  },
}));

const did = "did:plc:owner";
const at = (collection: string, rkey: string) =>
  `at://${did}/${collection}/${rkey}`;
const oldPub = at("pub.leaflet.publication", "pub");
const newPub = at("site.standard.publication", "pub");
const oldDoc = (rkey: string) => at("pub.leaflet.document", rkey);
const newDoc = (rkey: string) => at("site.standard.document", rkey);

const fn = migrate_user_to_standard as unknown as {
  fn: (ctx: object) => Promise<any>;
  opts: { onFailure: (ctx: object) => Promise<unknown> };
};
const migrate = () =>
  fn.fn({
    event: { data: { did } },
    step: { run: async (_: string, write: () => unknown) => write() },
  });
const flagged = () =>
  db.identities[0].metadata?.needsStandardSiteMigration === true;

beforeEach(() => {
  vi.mocked(restoreOAuthSession).mockResolvedValue({
    ok: true,
    value: { fetchHandler: () => {} },
  } as never);
  pds.writes = [];
  pds.reject.clear();
  failing.clear();
  for (const table in db) delete db[table];
  db.identities = [{ atp_did: did, metadata: null }];
  db.publications = [
    {
      uri: oldPub,
      identity_did: did,
      name: "Old name",
      record: {
        $type: "pub.leaflet.publication",
        name: "Old name",
        base_path: "me.leaflet.pub",
      },
    },
  ];
  db.documents = ["a", "b"].map((rkey) => ({
    uri: oldDoc(rkey),
    data: {
      $type: "pub.leaflet.document",
      title: `Old ${rkey}`,
      author: did,
      publication: oldPub,
      publishedAt: "2025-10-01T00:00:00.000Z",
      pages: [],
    },
  }));
  db.documents_in_publications = ["a", "b"].map((rkey) => ({
    document: oldDoc(rkey),
    publication: oldPub,
  }));
  db.leaflets_in_publications = [
    { leaflet: "a", publication: oldPub, doc: oldDoc("a") },
    { leaflet: "b", publication: oldPub, doc: oldDoc("b") },
    { leaflet: "draft", publication: oldPub, doc: null },
  ];
  db.publication_domains = [{ domain: "me.leaflet.pub", publication: oldPub }];
});

test("copies everything and clears the flag", async () => {
  db.identities[0].metadata = { needsStandardSiteMigration: true };
  expect((await migrate()).stats.errors).toEqual([]);
  expect(pds.writes.sort()).toEqual([newDoc("a"), newDoc("b"), newPub]);
  expect(db.leaflets_in_publications).toEqual([
    { leaflet: "a", publication: newPub, doc: newDoc("a") },
    { leaflet: "b", publication: newPub, doc: newDoc("b") },
    { leaflet: "draft", publication: newPub, doc: null },
  ]);
  expect(flagged()).toBe(false);
});

test("a post that can't be written doesn't hold up the rest", async () => {
  pds.reject.add(newDoc("a"));
  const { success, stats } = await migrate();
  expect(success).toBe(false);
  expect(stats.errors).toEqual([`Document ${oldDoc("a")}: PDS said no`]);
  expect(pds.writes).toContain(newDoc("b"));
  expect(db.publication_domains[0].publication).toBe(newPub);
  expect(db.leaflets_in_publications.map((l) => l.publication)).toEqual([
    newPub,
    newPub,
    newPub,
  ]);
  expect(flagged()).toBe(true);
});

test("a later run finishes the job without touching what was copied", async () => {
  pds.reject.add(newDoc("a"));
  await migrate();
  pds.reject.clear();
  pds.writes = [];
  const find = (table: string, uri: string) =>
    db[table].find((r) => r.uri === uri)!;
  find("publications", newPub).name = "New name";
  find("documents", newDoc("b")).data.title = "Edited";

  expect((await migrate()).stats.errors).toEqual([]);
  expect(pds.writes).toEqual([newDoc("a")]);
  expect(find("publications", newPub).name).toBe("New name");
  expect(find("documents", newDoc("b")).data.title).toBe("Edited");
  expect(db.leaflets_in_publications[0].doc).toBe(newDoc("a"));
  expect(flagged()).toBe(false);
});

test("moves drafts and domains an earlier run left behind", async () => {
  await migrate();
  pds.writes = [];
  db.publication_domains[0].publication = oldPub;
  Object.assign(db.leaflets_in_publications[0], {
    publication: oldPub,
    doc: oldDoc("a"),
  });
  await migrate();
  expect(pds.writes).toEqual([]);
  expect(db.publication_domains[0].publication).toBe(newPub);
  expect(db.leaflets_in_publications[0]).toMatchObject({
    publication: newPub,
    doc: newDoc("a"),
  });
});

test("reports a reference update that fails", async () => {
  failing.add("publication_domains");
  expect((await migrate()).stats.errors).toEqual([
    "Updating references: publication_domains is down",
  ]);
  expect(flagged()).toBe(true);
});

test("a run that dies is flagged for a retry", async () => {
  await fn.opts.onFailure({ event: { data: { event: { data: { did } } } } });
  expect(flagged()).toBe(true);
});
