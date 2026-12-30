import { expect, test, vi } from "vitest";
import { sync_document_metadata } from "./sync_document_metadata";

const { documents } = vi.hoisted(() => ({ documents: [] as string[] }));
const publication = "at://did:plc:o/site.standard.publication/pub";

vi.mock("src/identity", () => ({
  idResolver: {
    did: { resolve: async () => ({ alsoKnownAs: ["at://o.test"] }) },
  },
}));
vi.mock("src/utils/revalidatePublication", () => ({
  revalidateDocumentPaths: vi.fn(),
}));
vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from(table: string) {
      let uri: unknown;
      const one = async () => ({
        error: null,
        data: {
          documents: documents.includes(uri as string) ? { uri } : null,
          documents_in_publications: { publication },
          publication_newsletter_settings: { enabled: true },
        }[table],
      });
      const query = {
        select: () => query,
        update: () => query,
        upsert: () => query,
        neq: () => query,
        eq: (column: string, value: unknown) => {
          if (column === "uri") uri = value;
          return query;
        },
        single: one,
        maybeSingle: one,
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: [{}], error: null }),
      };
      return query;
    },
  },
}));

const sync = async (rkey: string) => {
  const sendEvent = vi.fn();
  await (
    sync_document_metadata as unknown as { fn: (ctx: object) => Promise<void> }
  ).fn({
    event: {
      data: {
        document_uri: `at://did:plc:o/site.standard.document/${rkey}`,
        event_type: "create",
      },
    },
    step: { run: async (_: string, fn: () => unknown) => fn(), sendEvent },
  });
  return sendEvent.mock.calls.length;
};

test("emails a new post, but not a migrated copy of an old one", async () => {
  documents.push("at://did:plc:o/pub.leaflet.document/old");
  expect(await sync("new")).toBe(1);
  expect(await sync("old")).toBe(0);
});
