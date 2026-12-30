import { beforeEach, expect, test, vi } from "vitest";

const DID = "did:plc:owner";
const LEGACY = `at://${DID}/pub.leaflet.publication/one`;
const STANDARD = `at://${DID}/site.standard.publication/one`;
const OTHER = `at://${DID}/site.standard.publication/other`;
const READER = { id: "reader", atp_did: "did:plc:reader" };

const pub = (uri: string) => ({
  uri,
  identity_did: DID,
  publication_contributors: [],
});

let filedUnder: string[] = [];
let migrated = true;
let subscribedTo: string[] = [];
let paidAt: string[] = [];

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: (table: string) => {
      const query: any = {
        select: () => query,
        eq: () => query,
        order: () => query,
        in: async (_: string, uris: string[]) => ({
          data: migrated ? uris.map(pub) : [],
        }),
        maybeSingle: async () => ({
          data: {
            uri: `at://${DID}/site.standard.document/post`,
            data: {
              $type: "site.standard.document",
              title: "Gated",
              site: filedUnder[0],
              publishedAt: "2026-01-01T00:00:00Z",
              content: {
                $type: "pub.leaflet.content",
                pages: [
                  {
                    $type: "pub.leaflet.pages.linearDocument",
                    blocks: [
                      {
                        block: {
                          $type: "pub.leaflet.blocks.membersOnlyDelimiter",
                          audience: {
                            $type: "pub.leaflet.audience#subscribers",
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            },
            documents_in_publications: filedUnder.map((uri) => ({
              publications: pub(uri),
            })),
          },
        }),
      };
      return query;
    },
  },
}));
vi.mock("actions/viewerIdentity", () => ({
  getViewerIdentity: async () => READER,
}));
vi.mock("src/membership.server", () => ({
  isPublicationSubscriber: async (uri: string) => subscribedTo.includes(uri),
  getReaderMembership: async (uri: string) =>
    paidAt.includes(uri)
      ? { tier: "gold", status: "active", current_period_end: null }
      : null,
}));
vi.mock(
  "app/(app)/(published)/lish/[did]/[publication]/[rkey]/collectAndFetchBlockResources",
  () => ({
    collectAndFetchBlockResources: async () => ({
      bskyPostData: [],
      standardSitePostData: [],
      standardSitePublicationData: [],
    }),
  }),
);

import { getUnlockedPost } from "./getUnlockedPost";

const entitled = async () => (await getUnlockedPost("post")).entitled;

beforeEach(() => {
  filedUnder = [LEGACY];
  migrated = true;
  subscribedTo = [];
  paidAt = [];
});

test("a legacy-filed post unlocks for subscribers under either uri", async () => {
  expect(await entitled()).toBe(false);
  for (const uri of [LEGACY, STANDARD]) {
    subscribedTo = [uri];
    expect(await entitled()).toBe(true);
  }
});

test("a legacy-filed post unlocks for members under either uri", async () => {
  for (const uri of [LEGACY, STANDARD]) {
    paidAt = [uri];
    expect(await entitled()).toBe(true);
  }
});

test("an unmigrated publication's subscribers unlock its posts", async () => {
  migrated = false;
  subscribedTo = [LEGACY];
  expect(await entitled()).toBe(true);
});

test("a subscription to another publication the post is also in doesn't count", async () => {
  filedUnder = [LEGACY, OTHER];
  subscribedTo = [OTHER];
  expect(await entitled()).toBe(false);
});
