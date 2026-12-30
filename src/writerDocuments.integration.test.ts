import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "supabase/database.types";
import { searchWriterDocuments } from "./writerDocuments";

// Runs against the local supabase stack, with the same defaults as
// src/replicache/serverPullData.integration.test.ts.
const TEST_DB_URL =
  process.env.TEST_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const supabase = createClient<Database>(
  process.env.TEST_SUPABASE_URL ?? "http://127.0.0.1:54321",
  process.env.TEST_SUPABASE_SERVICE_KEY ??
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU",
);
const pool = new Pool({ connectionString: TEST_DB_URL, max: 5 });

const dbAvailable = await pool
  .query("select to_regclass('public.leaflet_contributors') is not null as ok")
  .then((r) => r.rows[0].ok as boolean)
  .catch(() => false);
if (!dbAvailable && process.env.CI)
  throw new Error(`Tests require a migrated database at ${TEST_DB_URL}`);

const run = randomUUID().slice(0, 13);
const me = `did:plc:me-${run}`;
const other = `did:plc:other-${run}`;
const entitySet = randomUUID();
const publications = {
  mine: `at://${me}/site.standard.publication/pub`,
  theirs: `at://${other}/site.standard.publication/pub`,
};
const documents: string[] = [];

async function createToken() {
  const root = randomUUID();
  const token = randomUUID();
  await pool.query(`insert into entities (id, set) values ($1, $2)`, [
    root,
    entitySet,
  ]);
  await pool.query(
    `insert into permission_tokens (id, root_entity) values ($1, $2)`,
    [token, root],
  );
  return token;
}

async function publish(
  did: string,
  rkey: string,
  title: string,
  day: number,
  options: {
    publication?: string;
    byline?: string[];
    collection?: string;
  } = {},
) {
  const collection = options.collection ?? "site.standard.document";
  const uri = `at://${did}/${collection}/${rkey}`;
  documents.push(uri);
  await pool.query(`insert into documents (uri, data) values ($1, $2)`, [
    uri,
    JSON.stringify({
      $type: collection,
      title,
      publishedAt: `2026-01-${String(day).padStart(2, "0")}T00:00:00.000Z`,
    }),
  ]);
  if (options.publication) {
    await pool.query(
      `insert into documents_in_publications (publication, document) values ($1, $2)`,
      [options.publication, uri],
    );
    const token = await createToken();
    await pool.query(
      `insert into leaflets_in_publications (publication, leaflet, doc, title) values ($1, $2, $3, $4)`,
      [options.publication, token, uri, title],
    );
    for (const contributor of options.byline ?? [])
      await pool.query(
        `insert into leaflet_contributors (leaflet, contributor_did) values ($1, $2)`,
        [token, contributor],
      );
  }
  return uri;
}

const titles = async (query: string, limit = 20) =>
  (await searchWriterDocuments(supabase, me, { query, limit })).map(
    (d) => d.title,
  );

describe.runIf(dbAvailable)("searchWriterDocuments", () => {
  beforeAll(async () => {
    await pool.query(`insert into entity_sets (id) values ($1)`, [entitySet]);
    for (const did of [me, other])
      await pool.query(
        `insert into identities (id, home_page, atp_did) values ($1, $2, $3)`,
        [randomUUID(), await createToken(), did],
      );
    await pool.query(
      `insert into publications (uri, name, identity_did) values ($1, 'My Pub', $2), ($3, 'Their Pub', $4)`,
      [publications.mine, me, publications.theirs, other],
    );
    await publish(me, "a", "Garden notes", 1, {
      publication: publications.mine,
      byline: [me],
    });
    await publish(me, "b", "Garden notes", 2);
    await publish(other, "c", "Shared garden", 3, {
      publication: publications.theirs,
      byline: [other, me],
    });
    await publish(other, "d", "Their garden", 4, {
      publication: publications.theirs,
      byline: [other],
    });
    await publish(me, "e", "100% done", 5);
    await publish(me, "f", "Migrated", 6);
    await publish(me, "f", "Migrated", 6, {
      collection: "pub.leaflet.document",
    });

    const draft = await createToken();
    await pool.query(
      `insert into leaflets_in_publications (publication, leaflet, doc, title) values ($1, $2, null, 'Draft garden')`,
      [publications.theirs, draft],
    );
    await pool.query(
      `insert into leaflet_contributors (leaflet, contributor_did) values ($1, $2)`,
      [draft, me],
    );
  });

  afterAll(async () => {
    await pool.query(`delete from documents where uri = any($1)`, [documents]);
    await pool.query(`delete from publications where uri = any($1)`, [
      Object.values(publications),
    ]);
    await pool.query(`delete from identities where atp_did = any($1)`, [
      [me, other],
    ]);
    await pool.query(`delete from entity_sets where id = $1`, [entitySet]);
  });

  test("finds own and byline posts, newest first, without drafts or other people's posts", async () => {
    expect(
      await searchWriterDocuments(supabase, me, {
        query: " GARDEN ",
        limit: 20,
      }),
    ).toEqual([
      {
        uri: `at://${other}/site.standard.document/c`,
        title: "Shared garden",
        publicationName: "Their Pub",
      },
      {
        uri: `at://${me}/site.standard.document/b`,
        title: "Garden notes",
        publicationName: null,
      },
      {
        uri: `at://${me}/site.standard.document/a`,
        title: "Garden notes",
        publicationName: "My Pub",
      },
    ]);
  });

  test("an empty query lists recent posts, once per migrated twin", async () => {
    expect(await titles("")).toEqual([
      "Migrated",
      "100% done",
      "Shared garden",
      "Garden notes",
      "Garden notes",
    ]);
    expect(await titles("", 2)).toEqual(["Migrated", "100% done"]);
  });

  test("wildcard characters match literally", async () => {
    expect(await titles("100%")).toEqual(["100% done"]);
    expect(await titles("G_rden")).toEqual([]);
  });
});

afterAll(() => pool.end());
