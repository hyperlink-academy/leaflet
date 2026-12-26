// @vitest-environment jsdom
import { Blob } from "node:buffer";
import type { Replicache } from "replicache";
import type { Block } from "components/Blocks/Block";
import type { ReplicacheMutators } from "src/replicache";
import { v7 } from "uuid";
import { afterEach, expect, test, vi } from "vitest";
import { callRPC } from "app/api/rpc/client";
import { copySelection, type ClipboardSource } from "../copySelection";
import { buildBlocksFromPasteHTML } from "./htmlToBlocks";
import { hasLeafletClipboardMarkup } from "./clipboardBlocks";
import { buildTableGraph } from "src/replicache/table";
import { encodeTableCell, tableCellDocument } from "./tableClipboard";

vi.mock("app/api/rpc/client", () => ({ callRPC: vi.fn() }));
vi.mock("components/Blocks/TextBlock/useCollabText", () => ({
  flushPendingTextWrites: async () => {},
}));
afterEach(() => vi.unstubAllGlobals());

async function readCopy(
  rep: Replicache<ReplicacheMutators>,
  blocks: Block[],
  source?: ClipboardSource,
) {
  class TestClipboardItem {
    constructor(public entries: Record<string, Promise<Blob>>) {}
  }
  const write = vi.fn(async (_items: TestClipboardItem[]) => {});
  vi.stubGlobal("ClipboardItem", TestClipboardItem);
  vi.stubGlobal("Blob", Blob);
  vi.stubGlobal("navigator", { clipboard: { write } });
  await copySelection(rep, blocks, source);
  const { entries } = write.mock.calls[0][0][0];
  return {
    html: await (await entries["text/html"]).text(),
    plain: await (await entries["text/plain"]).text(),
  };
}

test("closed page cards expose a title and a known public URL on the clipboard", async () => {
  const tx = {
    scan: ({ prefix }: { prefix: string }) => ({
      toArray: async () =>
        [
          {
            entity: "card",
            attribute: "block/card",
            data: { type: "reference", value: "subpage" },
          },
          {
            entity: "subpage",
            attribute: "page/title",
            data: { type: "string", value: "Field notes" },
          },
          {
            entity: "subpage",
            attribute: "page/type",
            data: { type: "page-type-union", value: "doc" },
          },
        ].filter((fact) =>
          `${fact.entity}-${fact.attribute}`.startsWith(prefix),
        ),
    }),
  };
  const rep = {
    query: (read: (tx: unknown) => unknown) => read(tx),
  } as unknown as Replicache<ReplicacheMutators>;
  const blocks: Block[] = [
    {
      type: "card",
      entityID: "card",
      parent: "page",
      factID: "1",
      position: "a0",
    },
  ];
  const { html, plain } = await readCopy(rep, blocks, {
    publishedPageURL: (id) =>
      id === "subpage" ? "https://example.test/post?page=subpage" : undefined,
  });
  expect(plain).toContain(
    "[Field notes](https://example.test/post?page=subpage)",
  );
  expect(
    buildBlocksFromPasteHTML(html, {
      parent: "page",
      permission_set: "set",
    }).blocks.map((b) => b.type),
  ).toEqual(["card"]);
});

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

test("tables copy alone, beside other blocks, and inside linked pages", async () => {
  const cell = (html: string) => {
    const container = document.createElement("div");
    container.innerHTML = html;
    return encodeTableCell(tableCellDocument(container));
  };
  const axis = () => ({ entityID: v7(), factID: v7() });
  const facts = [
    ...buildTableGraph({
      table: "table",
      rows: [axis(), axis()],
      columns: [axis(), axis()],
      values: [
        [cell("Name"), cell("Qty")],
        [cell("Bolt"), cell("4")],
      ],
    }).facts,
    {
      entity: "table",
      attribute: "block/type",
      data: { type: "block-type-union", value: "table" },
    },
    {
      entity: "card",
      attribute: "block/card",
      data: { type: "reference", value: "subpage" },
    },
    {
      id: "subpage-table",
      entity: "subpage",
      attribute: "card/block",
      data: { type: "ordered-reference", value: "table", position: "a0" },
    },
  ].map((fact, i) => ({ id: `fact-${i}`, ...fact }));
  const tx = {
    scan: ({ prefix }: { prefix: string }) => ({
      toArray: async () =>
        facts.filter((fact) =>
          `${fact.entity}-${fact.attribute}`.startsWith(prefix),
        ),
    }),
  };
  const rep = {
    query: (read: (tx: unknown) => unknown) => read(tx),
  } as unknown as Replicache<ReplicacheMutators>;
  const block = (type: Block["type"], entityID: string): Block => ({
    type,
    entityID,
    parent: "page",
    factID: entityID,
    position: "a0",
  });
  const paste = (html: string) =>
    buildBlocksFromPasteHTML(html, { parent: "other", permission_set: "set" });

  const alone = await readCopy(rep, [block("table", "table")]);
  expect(alone.plain).toContain("| Bolt | 4   |");
  expect(paste(alone.html).blocks.map((b) => b.type)).toEqual(["table"]);

  const beside = await readCopy(rep, [
    block("table", "table"),
    block("poll", "poll"),
  ]);
  expect(paste(beside.html).blocks.map((b) => b.type)).toEqual([
    "table",
    "poll",
  ]);

  const linked = paste((await readCopy(rep, [block("card", "card")])).html);
  const pasted = linked.blocks[0].facts;
  const values = (attribute: string) =>
    pasted.flatMap((f) =>
      f.attribute === attribute && "value" in f.data ? [f.data.value] : [],
    );
  const entities = new Set(linked.extraEntities.map((e) => e.entityID));
  expect(values("table/row")).toHaveLength(2);
  expect(values("table/row/cell")).toHaveLength(4);
  for (const id of [
    ...values("table/row"),
    ...values("table/column"),
    ...values("table/row/cell"),
    ...values("table/cell/column"),
  ])
    expect(entities.has(id as string)).toBe(true);
});
