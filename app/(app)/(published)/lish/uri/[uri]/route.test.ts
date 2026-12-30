import { beforeEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

const { rows } = vi.hoisted(() => ({
  rows: {} as Record<string, unknown>,
}));
vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data: rows[table] ?? null }),
      };
      return query;
    },
  },
}));

import { GET } from "./route";
import { MAIN_SITE_URL } from "src/utils/customDomain";

const uri = "at://did:plc:me/site.standard.document/3abc";
const visit = async (host: string) => {
  const response = await GET(
    new NextRequest(`https://${host}/lish/uri/${encodeURIComponent(uri)}`, {
      headers: { host },
    }),
    { params: Promise.resolve({ uri: encodeURIComponent(uri) }) },
  );
  return [response.status, response.headers.get("location")];
};

beforeEach(() => {
  for (const key in rows) delete rows[key];
});

test("a Looseleaf linked from a custom domain opens on the main site", async () => {
  rows.documents = { uri };
  expect(await visit("blog.example.com")).toEqual([
    307,
    new URL("/p/did:plc:me/3abc", MAIN_SITE_URL).toString(),
  ]);
});

test("a Looseleaf linked from the main site stays on its host", async () => {
  rows.documents = { uri };
  expect(await visit("preview-1.vercel.app")).toEqual([
    307,
    "https://preview-1.vercel.app/p/did:plc:me/3abc",
  ]);
});

test("a publication post opens at its current domain and path", async () => {
  rows.documents_in_publications = {
    publication: "at://did:plc:me/site.standard.publication/pub",
    documents: {
      data: {
        $type: "site.standard.document",
        title: "Garden",
        site: "at://did:plc:me/site.standard.publication/pub",
        path: "/garden",
        publishedAt: "2026-01-01T00:00:00Z",
      },
    },
    publications: {
      record: {
        $type: "site.standard.publication",
        name: "Pub",
        url: "https://new.example.com",
      },
    },
  };
  expect(await visit("blog.example.com")).toEqual([
    307,
    "https://new.example.com/garden",
  ]);
});

test("a missing document is a 404", async () => {
  expect((await visit("blog.example.com"))[0]).toBe(404);
});
