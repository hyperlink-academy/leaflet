import { beforeEach, expect, test, vi } from "vitest";

let publications: { uri: string; name: string; identity_did: string }[] = [];
let filings: { document: string; publication: string; path: string }[] = [];

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: (table: string) => {
      let rows: any[] = table === "publications" ? publications : filings;
      let query: any = {
        select: () => query,
        eq: (column: string, value: string) => {
          rows = rows.filter((row) => row[column] === value);
          return query;
        },
        in: (column: string, values: string[]) => {
          const key = column === "documents.data->>path" ? "path" : column;
          rows = rows.filter((row) => values.includes(row[key]));
          return query;
        },
        or: (filter: string) => {
          const clauses = [...filter.matchAll(/(name|uri)\.eq\."([^"]*)"/g)];
          rows = rows.filter((row) =>
            clauses.some(([, column, value]) => row[column] === value),
          );
          return query;
        },
        order: () => {
          rows = rows.toSorted((a, b) => (a.uri < b.uri ? 1 : -1));
          return query;
        },
        limit: (count: number) => {
          rows = rows.slice(0, count);
          return query;
        },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (result: unknown) => void) =>
          resolve({ data: rows, error: null }),
      };
      return query;
    },
  },
}));

import { resolveDocumentFilter } from "./resolveDocumentFilter";
import { resolvePublicationFilter } from "./resolvePublicationFilter";

const did = "did:plc:a";
const legacy = (rkey: string) => `at://${did}/pub.leaflet.publication/${rkey}`;
const standard = (rkey: string) =>
  `at://${did}/site.standard.publication/${rkey}`;
const row = (uri: string, name: string) => ({ uri, name, identity_did: did });

beforeEach(() => {
  publications = [
    row(legacy("one"), "Old name"),
    row(standard("one"), "New name"),
    row(legacy("two"), "Unmigrated"),
  ];
  filings = [];
});

test("every spelling of a renamed publication resolves to the migrated one", async () => {
  for (const segment of ["Old name", "New name", "one"])
    expect(await resolvePublicationFilter(did, segment)).toBe(
      `uri.eq."${standard("one")}"`,
    );
});

test("a publication that hasn't migrated resolves to its legacy row", async () => {
  for (const segment of ["Unmigrated", "two"])
    expect(await resolvePublicationFilter(did, segment)).toBe(
      `uri.eq."${legacy("two")}"`,
    );
});

test("a current name wins over another publication's old one", async () => {
  publications.push(row(standard("three"), "Old name"));
  expect(await resolvePublicationFilter(did, "Old name")).toBe(
    `uri.eq."${standard("three")}"`,
  );
});

test("an unknown segment still matches nothing", async () => {
  const filter = await resolvePublicationFilter(did, "nope");
  expect(filter).toContain(`name.eq."nope"`);
  expect(filter).toContain(standard("nope"));
});

test("a post filed under the legacy uri is found by path, behind the publication's own", async () => {
  const post = (rkey: string) => `at://${did}/site.standard.document/${rkey}`;
  filings = [{ document: post("z"), publication: legacy("one"), path: "/hi" }];
  expect(await resolveDocumentFilter(did, standard("one"), "hi")).toBe(
    `uri.eq.${post("z")}`,
  );
  filings.push({
    document: post("a"),
    publication: standard("one"),
    path: "/hi",
  });
  expect(await resolveDocumentFilter(did, standard("one"), "hi")).toBe(
    `uri.eq.${post("a")}`,
  );
});

test("a legacy-filed path doesn't take over the rkey of the publication's own post", async () => {
  const post = (rkey: string) => `at://${did}/site.standard.document/${rkey}`;
  filings = [
    { document: post("abc"), publication: standard("one"), path: "/new-title" },
    { document: post("z"), publication: legacy("one"), path: "/abc" },
  ];
  expect(await resolveDocumentFilter(did, standard("one"), "abc")).toContain(
    `uri.eq.${post("abc")}`,
  );
});

test("a custom path that can't be an rkey resolves by path, or to nothing", async () => {
  const post = (rkey: string) => `at://${did}/site.standard.document/${rkey}`;
  const resolve = () =>
    resolveDocumentFilter(did, standard("one"), "hello world");
  expect(await resolve()).toBe("uri.is.null");
  for (const publication of [legacy("one"), standard("one")]) {
    filings = [{ document: post("abc"), publication, path: "/hello world" }];
    expect(await resolve()).toBe(`uri.eq.${post("abc")}`);
  }
});
