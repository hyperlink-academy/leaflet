// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { hydrateBlueskyPosts } from "./hydrateBlueskyPosts";
import { build } from "./testHelpers";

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
  const lookup = vi.fn(async () => fetched as never);
  await hydrateBlueskyPosts(facts, result.blueskyPosts, lookup);
  expect(lookup).toHaveBeenCalledExactlyOnceWith(uri);
  expect(
    facts
      .filter((f) => f.attribute === "block/bluesky-post")
      .map((f) => f.data.value),
  ).toEqual([fetched, fetched]);
});

test("a failed Bluesky fetch pastes a link to the public post", async () => {
  const result = build(
    `<div data-bluesky-post='{"post":{"uri":"${uri}"}}'></div>`,
  );
  const facts = result.blocks[0].facts;
  const fallbacks = await hydrateBlueskyPosts(
    facts,
    result.blueskyPosts,
    async () => undefined,
  );
  expect(fallbacks.has(result.blocks[0].entityID)).toBe(true);
  expect(facts).toMatchObject([
    { attribute: "block/type", data: { value: "link" } },
    {
      attribute: "link/url",
      data: { value: "https://bsky.app/profile/did:plc:example/post/example" },
    },
  ]);
});
