import { expect, test } from "vitest";
import { get_leaflet_data } from "./get_leaflet_data";

const EDIT = "c0ffee00-0000-4000-8000-000000000001";
const VIEW = "c0ffee00-0000-4000-8000-000000000002";

const load = (token_id: string, write: boolean) => {
  const data = {
    id: token_id,
    permission_token_rights: [
      {
        entity_set: "set",
        write,
        entity_sets: {
          permission_tokens: [
            {
              id: EDIT,
              leaflets_in_publications: [{ leaflet: EDIT, title: "In a pub" }],
              leaflets_to_documents: [{ leaflet: EDIT, title: "Standalone" }],
            },
            {
              id: VIEW,
              leaflets_in_publications: [],
              leaflets_to_documents: [],
            },
          ],
        },
      },
    ],
  };
  const query = {
    select: () => query,
    eq: () => query,
    single: async () => ({ data, error: null }),
  };
  return get_leaflet_data.handler({ token_id }, {
    supabase: { from: () => query },
  } as unknown as Parameters<typeof get_leaflet_data.handler>[1]);
};

test("a view-only link never receives the edit link", async () => {
  const json = JSON.stringify(await load(VIEW, false));
  expect(json).not.toContain(EDIT);
  expect(json).toContain("In a pub");
  expect(json).toContain("Standalone");
});

test("an edit link still receives the view-only link", async () => {
  const json = JSON.stringify(await load(EDIT, true));
  expect(json).toContain(VIEW);
  expect(json).toContain(EDIT);
});
