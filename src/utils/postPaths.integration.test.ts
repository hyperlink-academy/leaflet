import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { Pool } from "pg";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import type { Database } from "supabase/database.types";
import {
  findPostByPath,
  getClaimedPaths,
  resolvePublicationPost,
} from "./postPaths";
import { resolveStandardSitePostUrl } from "./resolveStandardSitePostUrl";

// Only reached as a default argument these tests always override.
vi.mock("supabase/serverClient", () => ({ supabaseServerClient: null }));

// Runs against the local supabase stack, like the pull integration tests, and
// never reads .env.local so it can't point at production.
const TEST_DB_URL =
  process.env.TEST_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const TEST_SUPABASE_URL =
  process.env.TEST_SUPABASE_URL ?? "http://127.0.0.1:54321";
// The standard supabase-CLI local demo credentials (`supabase status`).
const TEST_SUPABASE_SERVICE_KEY =
  process.env.TEST_SUPABASE_SERVICE_KEY ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const pool = new Pool({ connectionString: TEST_DB_URL, max: 3 });
const supabase = createClient<Database>(
  TEST_SUPABASE_URL,
  TEST_SUPABASE_SERVICE_KEY,
);

const dbAvailable = await pool
  .query("select 1 from pg_tables where tablename = 'post_paths'")
  .then((r) => r.rowCount === 1)
  .catch(() => false);
if (!dbAvailable) {
  if (process.env.CI)
    throw new Error(
      `Post path integration tests require a migrated database at ${TEST_DB_URL}`,
    );
  console.warn(
    `Skipping post path integration tests: no migrated database at ${TEST_DB_URL}`,
  );
}

const did = `did:plc:${randomUUID().replaceAll("-", "").slice(0, 24)}`;
const host = `${randomUUID()}.example`;
const pub = `at://${did}/site.standard.publication/pub`;
const otherPub = `at://${did}/site.standard.publication/other`;
const docUri = (rkey: string) => `at://${did}/site.standard.document/${rkey}`;

const entitySet = randomUUID();
async function addDraft() {
  const [entity, token] = [randomUUID(), randomUUID()];
  await pool.query("insert into entities (id, set) values ($1, $2)", [
    entity,
    entitySet,
  ]);
  await pool.query(
    "insert into permission_tokens (id, root_entity) values ($1, $2)",
    [token, entity],
  );
  return token;
}
async function addPost(rkey: string, path: string | null, publication = pub) {
  const uri = docUri(rkey);
  await pool.query("insert into documents (uri, data) values ($1, $2)", [
    uri,
    { $type: "site.standard.document", site: publication, title: rkey, path },
  ]);
  await pool.query(
    "insert into documents_in_publications (publication, document) values ($1, $2)",
    [publication, uri],
  );
  return uri;
}
const claim = (
  path: string,
  owner: { document?: string; leaflet?: string },
  publication = pub,
) =>
  pool.query(
    "insert into post_paths (publication, path, document, leaflet) values ($1, $2, $3, $4)",
    [publication, path, owner.document ?? null, owner.leaflet ?? null],
  );
const claims = async (path: string) =>
  (
    await pool.query(
      "select * from post_paths where publication = $1 and path = $2",
      [pub, path],
    )
  ).rows;

beforeAll(async () => {
  if (!dbAvailable) return;
  await pool.query("insert into identities (atp_did) values ($1)", [did]);
  await pool.query("insert into entity_sets (id) values ($1)", [entitySet]);
  for (const uri of [pub, otherPub])
    await pool.query(
      "insert into publications (uri, name, identity_did, record) values ($1, $2, $3, $4)",
      [
        uri,
        uri.split("/").at(-1),
        did,
        {
          $type: "site.standard.publication",
          name: "Pub",
          url: uri === pub ? `https://${host}` : `https://other.${host}`,
        },
      ],
    );
});

afterAll(async () => {
  if (dbAvailable) {
    await pool.query("delete from publications where identity_did = $1", [did]);
    await pool.query("delete from documents where uri like $1", [
      `at://${did}/%`,
    ]);
    await pool.query("delete from entity_sets where id = $1", [entitySet]);
    await pool.query("delete from identities where atp_did = $1", [did]);
  }
  await pool.end();
});

describe.runIf(dbAvailable)("post paths", () => {
  test("a post resolves by record path however it was stored, and by ID", async () => {
    const posts = {
      plain: await addPost("a1", "/plain"),
      bare: await addPost("a2", "bare"),
      trailing: await addPost("a3", "/trailing/"),
      "blog/nested": await addPost("a4", "/blog/nested"),
    };
    for (const [path, uri] of Object.entries(posts)) {
      expect(await findPostByPath(supabase, pub, path)).toBe(uri);
      expect(await findPostByPath(supabase, pub, `/${path}`)).toBe(uri);
    }
    expect(await resolvePublicationPost(supabase, pub, "/a1")).toBe(
      posts.plain,
    );
    expect(await resolvePublicationPost(supabase, pub, "/nope")).toBeNull();
    expect(
      await resolvePublicationPost(supabase, pub, "/not a key"),
    ).toBeNull();
    expect(await resolvePublicationPost(supabase, pub, "/")).toBeNull();
  });

  test("the same path resolves separately in each publication", async () => {
    const here = await addPost("b1", "/shared");
    const there = await addPost("b2", "/shared", otherPub);
    expect(await findPostByPath(supabase, pub, "/shared")).toBe(here);
    expect(await findPostByPath(supabase, otherPub, "/shared")).toBe(there);
    expect(await resolvePublicationPost(supabase, pub, "/b2")).toBeNull();
  });

  test("a claimed path keeps its post when a newer record takes the path", async () => {
    const first = await addPost("c1", "/rules");
    const second = await addPost("c2", "/rules");
    expect(await findPostByPath(supabase, pub, "/rules")).toBe(second);
    await claim("/rules", { document: first });
    expect(await findPostByPath(supabase, pub, "/rules")).toBe(first);
  });

  test("a path the post no longer uses still finds it", async () => {
    const post = await addPost("d1", "/new-name");
    await claim("/old-name", { document: post });
    await claim("/new-name", { document: post });
    expect(await findPostByPath(supabase, pub, "/old-name")).toBe(post);
    expect((await getClaimedPaths(supabase, post)).sort()).toEqual([
      "/new-name",
      "/old-name",
    ]);
  });

  test("only one of two simultaneous claims succeeds", async () => {
    const [one, two] = [await addPost("e1", "/e1"), await addPost("e2", "/e2")];
    const results = await Promise.allSettled([
      claim("/race", { document: one }),
      claim("/race", { document: two }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  test("a claim outlives its document while the draft remains", async () => {
    const [post, leaflet] = [await addPost("f1", "/kept"), await addDraft()];
    await claim("/kept", { document: post, leaflet });
    await pool.query("delete from documents where uri = $1", [post]);
    expect(await claims("/kept")).toMatchObject([{ document: null, leaflet }]);
    expect(await findPostByPath(supabase, pub, "/kept")).toBeNull();
    await pool.query("delete from permission_tokens where id = $1", [leaflet]);
    expect(await claims("/kept")).toEqual([]);
  });

  test("a claim goes with its document when there is no draft", async () => {
    const post = await addPost("g1", "/gone");
    await claim("/gone", { document: post });
    await pool.query("delete from documents where uri = $1", [post]);
    expect(await claims("/gone")).toEqual([]);
  });

  test("pasted urls resolve by current path, old path and ID", async () => {
    const post = await addPost("h1", "/pasted");
    await claim("/was-pasted", { document: post });
    for (const path of ["pasted", "was-pasted", "h1", "pasted/l-quote/0_1-0_5"])
      for (const base of [
        `https://${host}`,
        `https://leaflet.pub/lish/${did}/pub`,
      ])
        expect(
          await resolveStandardSitePostUrl(`${base}/${path}`, supabase),
        ).toBe(post);
  });
});
