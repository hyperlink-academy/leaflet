import { expect, test, vi } from "vitest";
import { searchPublications } from "./importSubscribers";

const row = (collection: string, rkey: string, name: string) => ({
  uri: `at://did:plc:o/${collection}.publication/${rkey}`,
  name,
  identity_did: "did:plc:o",
  publication_email_subscribers: [{ count: 0 }],
});
const rows = [
  row("pub.leaflet", "moved", "Conf News"),
  row("site.standard", "moved", "Renamed"),
  row("pub.leaflet", "legacy", "Conf Notes"),
];

vi.mock("src/auth", () => ({ getAuthIdentity: async () => ({ id: "admin" }) }));
vi.mock("src/adminAllowlist", () => ({ isAdminIdentity: () => true }));
vi.mock("src/identity", () => ({
  getProfiles: async () => new Map(),
  idResolver: { handle: { resolve: async () => undefined } },
}));
vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: () => ({
      select: () => ({
        ilike: (_: string, v: string) => ({
          limit: async () => ({
            data: rows.filter((r) => r.name.includes(v.replaceAll("%", ""))),
          }),
        }),
        in: async (_: string, uris: string[]) => ({
          data: rows.filter((r) => uris.includes(r.uri)),
        }),
      }),
    }),
  },
}));

test("offers the migrated publication in place of its legacy row", async () => {
  const result = await searchPublications("Conf");
  expect(result.ok && result.value.map((p) => p.uri)).toEqual([
    rows[1].uri,
    rows[2].uri,
  ]);
});
