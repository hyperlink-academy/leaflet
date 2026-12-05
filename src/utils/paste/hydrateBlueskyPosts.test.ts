// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import {
  hydrateBlueskyPosts,
  stageBlueskyPostLinks,
} from "./hydrateBlueskyPosts";
import { build } from "./testHelpers";
import { mutations, type MutationContext } from "src/replicache/mutations";

const uri = "at://did:plc:example/app.bsky.feed.post/example";

test("legacy and native clipboard embeds retain only the URI until fetched", async () => {
  const div = document.createElement("div");
  const thread = { post: { uri, record: { text: "forged" } } };
  div.setAttribute("data-bluesky-post", JSON.stringify(thread));
  const native = div.cloneNode(false) as HTMLElement;
  native.removeAttribute("data-bluesky-post");
  native.setAttribute("data-leaflet-block", "bluesky-post");
  native.setAttribute(
    "data-leaflet-config",
    JSON.stringify({
      facts: [
        {
          attribute: "block/bluesky-post",
          data: { type: "bluesky-post", value: thread },
        },
      ],
    }),
  );
  const result = build(div.outerHTML + native.outerHTML);
  const facts = result.blocks.flatMap((block) => block.facts);
  expect(facts.some((fact) => fact.attribute === "block/bluesky-post")).toBe(
    false,
  );
  const fetched = { post: { uri, record: { text: "from Bluesky" } } };
  const staged = stageBlueskyPostLinks(facts, result.blueskyPosts);
  let resolve!: (value: typeof fetched) => void;
  const pending = new Promise<typeof fetched>((done) => {
    resolve = done;
  });
  const finishPastedBlueskyPost = vi.fn(async () => {});
  const rep = { mutate: { finishPastedBlueskyPost } } as unknown as Parameters<
    typeof hydrateBlueskyPosts
  >[0];
  const lookup = vi.fn(() => pending as never);
  const enrichment = hydrateBlueskyPosts(rep, staged, lookup);
  expect(finishPastedBlueskyPost).not.toHaveBeenCalled();
  expect(facts.filter((f) => f.attribute === "link/url")).toHaveLength(2);
  resolve(fetched);
  await enrichment;
  expect(lookup).toHaveBeenCalledExactlyOnceWith(uri);
  expect(finishPastedBlueskyPost.mock.calls).toEqual(
    staged.map(({ entityID }) => [
      expect.objectContaining({
        entity: entityID,
        post: fetched,
        ignoreUndo: true,
      }),
    ]),
  );
});

test("a failed Bluesky fetch pastes a link to the public post", async () => {
  const result = build(
    `<div data-bluesky-post='{"post":{"uri":"${uri}"}}'></div>`,
  );
  const facts = result.blocks[0].facts;
  const staged = stageBlueskyPostLinks(facts, result.blueskyPosts);
  const finishPastedBlueskyPost = vi.fn(async () => {});
  await hydrateBlueskyPosts(
    { mutate: { finishPastedBlueskyPost } } as unknown as Parameters<
      typeof hydrateBlueskyPosts
    >[0],
    staged,
    async () => undefined,
  );
  expect(finishPastedBlueskyPost).toHaveBeenCalledWith({
    entity: result.blocks[0].entityID,
    uri,
    linkURL: "https://bsky.app/profile/did:plc:example/post/example",
    ignoreUndo: true,
  });
  expect(facts.slice(0, 2)).toMatchObject([
    { attribute: "block/type", data: { value: "link" } },
    {
      attribute: "link/url",
      data: {
        value: "https://bsky.app/profile/did:plc:example/post/example",
      },
    },
  ]);
});

test.each(["removed", "edited", "untouched"])(
  "a background response only upgrades a link still waiting for that post (%s)",
  async (state) => {
    const linkURL = "https://bsky.app/profile/did:plc:example/post/example";
    const stored: Record<string, unknown[]> =
      state === "removed"
        ? {}
        : {
            "bluesky-post/url": [{ id: "pending", data: { value: uri } }],
            "block/type": [{ id: "type", data: { value: "link" } }],
            "link/url": [
              {
                id: "url",
                data: {
                  value: state === "edited" ? "https://example.test" : linkURL,
                },
              },
            ],
          };
    const assertFact = vi.fn(async () => {});
    const retractFact = vi.fn(async () => {});
    const ctx = {
      scanIndex: {
        eav: async (_entity: string, attribute: string) =>
          stored[attribute] ?? [],
      },
      assertFact,
      retractFact,
    } as unknown as MutationContext;
    const post = { post: { uri } } as never;
    await mutations.finishPastedBlueskyPost(
      { entity: "paste", uri, linkURL, post },
      ctx,
    );
    if (state === "untouched") {
      expect(retractFact.mock.calls).toEqual([["pending"], ["url"]]);
      expect(assertFact).toHaveBeenCalledWith(
        expect.objectContaining({ attribute: "block/bluesky-post" }),
      );
    } else {
      expect(retractFact).not.toHaveBeenCalled();
      expect(assertFact).not.toHaveBeenCalled();
    }
  },
);
