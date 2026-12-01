// @vitest-environment jsdom
import { Blob } from "node:buffer";
import type { Replicache } from "replicache";
import type { Block } from "components/Blocks/Block";
import type { ReplicacheMutators } from "src/replicache";
import { afterEach, expect, test, vi } from "vitest";
import { callRPC } from "app/api/rpc/client";
import { copySelection } from "../copySelection";
import { buildBlocksFromPasteHTML } from "./htmlToBlocks";
import { hasLeafletClipboardMarkup } from "./clipboardBlocks";

vi.mock("app/api/rpc/client", () => ({ callRPC: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

async function readCopy(rep: Replicache<ReplicacheMutators>, blocks: Block[]) {
  class TestClipboardItem {
    constructor(public entries: Record<string, Promise<Blob>>) {}
  }
  const write = vi.fn(async (_items: TestClipboardItem[]) => {});
  vi.stubGlobal("ClipboardItem", TestClipboardItem);
  vi.stubGlobal("Blob", Blob);
  vi.stubGlobal("navigator", { clipboard: { write } });
  await copySelection(rep, blocks);
  const { entries } = write.mock.calls[0][0][0];
  return {
    html: await (await entries["text/html"]).text(),
    plain: await (await entries["text/plain"]).text(),
  };
}

test("writes public hyperlinks and restores the native cards from the same clipboard", async () => {
  const postURI = "at://did:plc:example/site.standard.document/example";
  const publicationURI =
    "at://did:plc:example/site.standard.publication/example";
  const bskyURI = "at://did:plc:example/app.bsky.feed.post/example";
  vi.mocked(callRPC)
    .mockResolvedValueOnce({
      result: {
        posts: [
          {
            uri: postURI,
            record: {
              title: "A post",
              site: "https://example.test",
              path: "/post",
            },
          },
        ],
      },
    } as never)
    .mockResolvedValueOnce({
      result: {
        publications: [
          {
            uri: publicationURI,
            record: {
              $type: "site.standard.publication",
              name: "A publication",
              url: "https://example.test/blog",
            },
          },
        ],
      },
    } as never);
  const entries = [
    {
      entity: "link",
      attribute: "link/url",
      data: { type: "string", value: "https://example.test/link" },
    },
    {
      entity: "post",
      attribute: "block/standard-site-post",
      data: { type: "string", value: postURI },
    },
    {
      entity: "bsky",
      attribute: "block/bluesky-post",
      data: { type: "bluesky-post", value: { post: { uri: bskyURI } } },
    },
    {
      entity: "pub",
      attribute: "block/standard-site-publication",
      data: { type: "string", value: publicationURI },
    },
  ];
  const transaction = {
    scan: ({ prefix }: { prefix: string }) => ({
      toArray: async () =>
        entries.filter((fact) =>
          `${fact.entity}-${fact.attribute}`.startsWith(prefix),
        ),
    }),
  };
  const rep = {
    query: (read: (tx: typeof transaction) => unknown) => read(transaction),
  } as unknown as Replicache<ReplicacheMutators>;
  const blocks: Block[] = [
    {
      type: "link",
      entityID: "link",
      parent: "page",
      factID: "1",
      position: "a0",
    },
    {
      type: "standard-site-post",
      entityID: "post",
      parent: "page",
      factID: "2",
      position: "a1",
    },
    {
      type: "bluesky-post",
      entityID: "bsky",
      parent: "page",
      factID: "3",
      position: "a2",
    },
    {
      type: "standard-site-publication",
      entityID: "pub",
      parent: "page",
      factID: "4",
      position: "a3",
    },
  ];
  const { html, plain } = await readCopy(rep, blocks);
  expect(plain).toContain("https://example.test/link");
  expect(plain).toContain("https://example.test/post");
  expect(plain).toContain("/lish/did:plc:example/example");
  expect(plain).toContain(
    "https://bsky.app/profile/did:plc:example/post/example",
  );
  expect(plain).not.toContain("at://");
  const pasted = buildBlocksFromPasteHTML(html, {
    parent: "other-page",
    permission_set: "set",
  });
  expect(pasted.blocks.map((block) => block.type)).toEqual(
    blocks.map((block) => block.type),
  );
  expect(
    pasted.blocks.every((block, i) => block.entityID !== blocks[i].entityID),
  ).toBe(true);
});

test("a copy of only ordinary blocks is recognized as a native canvas paste", async () => {
  const tx = { scan: () => ({ toArray: async () => [] }) };
  const rep = {
    query: (read: (tx: unknown) => unknown) => read(tx),
  } as unknown as Replicache<ReplicacheMutators>;
  const selection: Block[] = [
    {
      type: "horizontal-rule",
      entityID: "rule",
      parent: "page",
      factID: "1",
      position: "a0",
    },
    {
      type: "horizontal-rule",
      entityID: "rule-2",
      parent: "page",
      factID: "2",
      position: "a1",
    },
  ];
  const { html, plain } = await readCopy(rep, selection);
  expect(hasLeafletClipboardMarkup(html)).toBe(true);
  expect(hasLeafletClipboardMarkup(plain)).toBe(false);
  const pasted = buildBlocksFromPasteHTML(html, {
    parent: "canvas",
    permission_set: "set",
    destination: { canvas: true },
  });
  expect(pasted.blocks.map((block) => [block.type, block.parent])).toEqual([
    ["horizontal-rule", "canvas"],
    ["horizontal-rule", "canvas"],
  ]);
});
