import { beforeEach, expect, test, vi } from "vitest";

const LEGACY = "at://did:plc:a/pub.leaflet.publication/one";
const STANDARD = "at://did:plc:a/site.standard.publication/one";
const UNMIGRATED = "at://did:plc:a/pub.leaflet.publication/two";
const READER = "did:plc:reader";

const selects: string[] = [];
let stored: string[] = [];
let viewer: string | null = null;

const row = (uri: string) => ({
  uri,
  identity_did: "did:plc:a",
  record: {
    $type: "site.standard.publication",
    name: uri,
    url: "https://example.com",
  },
});

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: (table: string) => {
      let uris = stored;
      const query: any = {
        select: (columns: string) => {
          selects.push(columns);
          return query;
        },
        eq: () => query,
        order: () => query,
        limit: () => query,
        in: (_: string, wanted: string[]) => {
          uris = stored.filter((uri) => wanted.includes(uri));
          return query;
        },
        then: (resolve: (result: unknown) => void) =>
          resolve({
            data:
              table === "publications"
                ? uris.map(row)
                : [{ uri: "sub", created_at: "", publications: row(LEGACY) }],
          }),
      };
      return query;
    },
  },
}));
vi.mock("src/auth", () => ({
  getAuthIdentity: async () => viewer && { atp_did: viewer },
}));
vi.mock("src/identity", () => ({
  idResolver: { did: { resolve: async () => null } },
}));

import {
  getRecommendedPublications,
  getSubscriptions,
} from "./getSubscriptions";

beforeEach(() => {
  selects.length = 0;
  stored = [LEGACY, STANDARD, UNMIGRATED];
  viewer = null;
});

test("recommendations keep their order and offer the migrated publication once", async () => {
  const listings = await getRecommendedPublications([
    UNMIGRATED,
    LEGACY,
    STANDARD,
  ]);
  expect(listings.map((pub) => pub.uri)).toEqual([UNMIGRATED, STANDARD]);
});

test("only your own subscription list keeps the stored uri", async () => {
  const uris = async () =>
    (await getSubscriptions(READER)).subscriptions.map((pub) => pub.uri);
  expect(await uris()).toEqual([STANDARD]);
  viewer = READER;
  expect(await uris()).toEqual([LEGACY]);
});

test("listings never request post content or other subscribers", async () => {
  await getRecommendedPublications([LEGACY]);
  await getSubscriptions(READER);
  expect(selects).toHaveLength(3);
  for (const columns of selects) {
    const publication = columns.replace(/^\*, /, "");
    expect(publication).not.toContain("*");
    expect(publication).not.toContain("publication_subscriptions");
    expect(publication).toContain("documents(sort_date)");
  }
});
