import { beforeEach, expect, test, vi } from "vitest";

const DID = "did:plc:a";
const LEGACY = `at://${DID}/pub.leaflet.publication/one`;
const STANDARD = `at://${DID}/site.standard.publication/one`;
const post = (rkey: string) => `at://${DID}/site.standard.document/${rkey}`;

const paths = vi.hoisted(() => new Set<string>());
vi.mock("next/cache", () => ({
  revalidatePath: (path: string) => paths.add(path),
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

const publications = [
  { uri: LEGACY, name: "Old", record: null },
  { uri: STANDARD, name: "New", record: null },
];
const filings = [
  { publication: STANDARD, document: post("current"), date: "2026-01-02" },
  { publication: STANDARD, document: post("faraway"), date: "2026-01-09" },
  { publication: STANDARD, document: post("last"), date: "2026-01-10" },
  { publication: LEGACY, document: post("stuck"), date: "2026-01-03" },
  {
    publication: LEGACY,
    document: `at://${DID}/pub.leaflet.document/last`,
    date: "2026-01-09",
  },
].map((row) => ({
  ...row,
  publications: publications.find((pub) => pub.uri === row.publication),
  documents: {
    uri: row.document,
    sort_date: row.date,
    path: null,
    title: "Post",
    publishedAt: row.date,
  },
}));

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: (table: string) => {
      let rows: any[] =
        table === "publications"
          ? publications
          : table === "documents_in_publications"
            ? filings
            : [];
      const query: any = {
        select: () => query,
        eq: (column: string, value: string) => {
          rows = rows.filter((row) => row[column] === value);
          return query;
        },
        in: (column: string, values: string[]) => {
          rows = rows.filter((row) => values.includes(row[column]));
          return query;
        },
        maybeSingle: async () => ({ data: rows[0] ?? null }),
        then: (resolve: (result: unknown) => void) => resolve({ data: rows }),
      };
      return query;
    },
  },
}));

import {
  revalidateAllPublicationPaths,
  revalidateDocumentPaths,
} from "./revalidatePublication";

beforeEach(() => paths.clear());

test("editing a post drops the pages of posts filed under the legacy uri", async () => {
  await revalidateDocumentPaths(post("current"));
  for (const base of ["one", "New", "Old"]) {
    expect(paths).toContain(`/lish/${DID}/${base}/current`);
    expect(paths).toContain(`/lish/${DID}/${base}/stuck`);
  }
  // Migrated copies of old posts aren't legacy-filed.
  expect(paths).not.toContain(`/lish/${DID}/one/last`);
});

test("a comment leaves neighbouring posts alone", async () => {
  await revalidateDocumentPaths(post("current"), { neighbours: false });
  expect(paths).toContain(`/lish/${DID}/one/current`);
  expect(paths).not.toContain(`/lish/${DID}/one/stuck`);
});

test("publication changes drop every address of the subscribe page", async () => {
  await revalidateAllPublicationPaths(STANDARD, ["New"]);
  for (const segment of ["one", "New", "Old"]) {
    expect(paths).toContain(`/lish/${DID}/${segment}/subscribe`);
    expect(paths).toContain(`/subscribe/${DID}/${segment}`);
  }
  expect(paths).toContain(`/lish/${DID}/one/stuck`);
});
