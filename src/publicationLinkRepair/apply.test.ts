import { beforeEach, expect, test, vi } from "vitest";

const indexed = vi.hoisted(() => vi.fn());
vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: () => ({ delete: () => ({ eq: async () => ({ error: null }) }) }),
  },
}));
vi.mock("src/subscriptions/indexSubscription", () => ({
  indexSubscription: indexed,
}));
vi.mock("src/utils/writeRecommendations", () => ({}));
vi.mock("src/utils/revalidatePublication", () => ({}));

import { applyLinkRepair } from "./apply";

const LEGACY = "at://did:plc:owner/pub.leaflet.publication/3abc";
const STANDARD = "at://did:plc:owner/site.standard.publication/3abc";
const OTHER = "at://did:plc:owner/site.standard.publication/3other";
const uri = (rkey: string) =>
  `at://did:plc:me/site.standard.graph.subscription/${rkey}`;

let repo: Record<string, string>;
const put = vi.fn();
const del = vi.fn();
const agent = {
  com: {
    atproto: {
      repo: {
        getRecord: async ({ rkey }: { rkey: string }) => {
          if (!repo[rkey])
            throw Object.assign(new Error(), { error: "RecordNotFound" });
          return {
            data: { cid: `cid-${rkey}`, value: { publication: repo[rkey] } },
          };
        },
        putRecord: put,
        deleteRecord: del,
      },
    },
  },
} as never;

const update = {
  action: "update" as const,
  uri: uri("1"),
  links: { [LEGACY]: STANDARD },
};
const remove = {
  action: "delete" as const,
  uri: uri("1"),
  publication: STANDARD,
  keep: uri("2"),
};
beforeEach(() => vi.clearAllMocks());

test("a stale subscription is rewritten in place, guarded by its cid", async () => {
  repo = { "1": LEGACY };
  expect(await applyLinkRepair(agent, update)).toBe("repaired");
  expect(put.mock.calls[0][0]).toMatchObject({
    rkey: "1",
    swapRecord: "cid-1",
    record: { publication: STANDARD },
  });
  expect(indexed.mock.calls[0][1]).toMatchObject({
    uri: uri("1"),
    publication: STANDARD,
  });
});

test("a retry after the write landed only finishes the index", async () => {
  repo = { "1": STANDARD };
  expect(await applyLinkRepair(agent, update)).toBe("repaired");
  expect(put).not.toHaveBeenCalled();
  expect(indexed).toHaveBeenCalledOnce();
});

test("an unsubscribe since the plan isn't undone", async () => {
  repo = {};
  expect(await applyLinkRepair(agent, update)).toBe("skipped");
  expect(put).not.toHaveBeenCalled();
  expect(indexed).not.toHaveBeenCalled();
});

test("a duplicate is deleted and the kept record indexed", async () => {
  repo = { "1": LEGACY, "2": STANDARD };
  expect(await applyLinkRepair(agent, remove)).toBe("deleted");
  expect(del.mock.calls[0][0]).toMatchObject({
    rkey: "1",
    swapRecord: "cid-1",
  });
  expect(indexed.mock.calls[0][1]).toMatchObject({ uri: uri("2") });
});

test.each([
  ["the kept record is gone", { "1": LEGACY }],
  ["the kept record changed", { "1": LEGACY, "2": OTHER }],
  ["the duplicate changed", { "1": OTHER, "2": STANDARD }],
])("nothing is deleted when %s", async (_, state) => {
  repo = state as Record<string, string>;
  expect(await applyLinkRepair(agent, remove)).toBe("skipped");
  expect(del).not.toHaveBeenCalled();
});
