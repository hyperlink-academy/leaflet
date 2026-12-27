import { describe, expect, it } from "vitest";
import { processBlocksToPages } from "./factsToPagesRecord";
import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { buildTableGraph, tableCellID } from "src/replicache/table";
import { createYjsText } from "./createYjsText";
import { v7 } from "uuid";
import { PubLeafletBlocksTable } from "lexicons/api";
import * as Y from "yjs";
import { fromByteArray } from "base64-js";

let n = 0;
const fact = (f: Omit<Fact<Attribute>, "id">) =>
  ({ id: `f${n++}`, ...f }) as Fact<Attribute>;
const block = (entity: string, value: string) =>
  fact({
    entity,
    attribute: "block/type",
    data: { type: "block-type-union", value },
  } as Omit<Fact<"block/type">, "id">);
const child = (parent: string, value: string, position: string) =>
  fact({
    entity: parent,
    attribute: "card/block",
    data: { type: "ordered-reference", value, position },
  });

describe("processBlocksToPages", () => {
  it("publishes table cells in order, without private comments, and pads a missing intersection", async () => {
    const table = v7();
    const axis = () => ({ entityID: v7(), factID: v7() });
    const rows = [axis(), axis()];
    const columns = [axis(), axis()];
    const commentID = v7();
    const doc = new Y.Doc();
    const paragraph = new Y.XmlElement("paragraph");
    const text = new Y.XmlText();
    text.insert(0, "Name", { comment: { commentID } });
    paragraph.insert(0, [text]);
    doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
    const commented = fromByteArray(Y.encodeStateAsUpdate(doc));
    doc.destroy();
    const graph = buildTableGraph({
      table,
      rows,
      columns,
      style: "striped",
      borders: false,
      alignments: ["left", "right"],
      values: [
        [commented, createYjsText("Price")],
        [createYjsText("Bolt"), ""],
      ],
    });
    const missing = tableCellID(rows[1].entityID, columns[1].entityID);
    const { pages } = await processBlocksToPages({
      facts: [
        fact({
          entity: "root",
          attribute: "root/page",
          data: { type: "ordered-reference", value: "page", position: "a0" },
        }),
        child("page", table, "a0"),
        block(table, "table"),
        fact({
          entity: tableCellID(rows[0].entityID, columns[0].entityID),
          attribute: "block/comment",
          data: { type: "ordered-reference", value: commentID, position: "a0" },
        }),
        fact({
          entity: commentID,
          attribute: "block/text",
          data: { type: "text", value: createYjsText("Private reviewer note") },
        }),
        ...graph.facts
          .filter(
            (f) =>
              f.entity !== missing &&
              (!("value" in f.data) || f.data.value !== missing),
          )
          .map((f) => ({ id: v7(), ...f })),
      ],
      root_entity: "root",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    const published = pages[0].blocks[0].block;
    expect(JSON.stringify(pages)).not.toContain(commentID);
    expect(PubLeafletBlocksTable.validateMain(published).success).toBe(true);
    expect(published).toEqual({
      $type: "pub.leaflet.blocks.table",
      headerRow: true,
      style: "striped",
      borders: false,
      columnAlignments: ["left", "right"],
      rows: [
        { cells: [{ plaintext: "Name" }, { plaintext: "Price" }] },
        { cells: [{ plaintext: "Bolt" }, { plaintext: "" }] },
      ],
    });
  });

  it("writes no wider release for an Unlock Content gate, even with a leftover audience", async () => {
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
      child("page", "gate", "a0"),
      block("gate", "members-only-delimiter"),
      fact({
        entity: "gate",
        attribute: "block/members-only-audience",
        data: { type: "string", value: "paid" },
      }),
      // Kept from an earlier switch to Early Access and back.
      fact({
        entity: "gate",
        attribute: "block/members-only-wider-release-audience",
        data: { type: "audience-union", value: { audience: "public" } },
      }),
    ];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      publishedAt: "2026-01-01T00:00:00.000Z",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    expect((pages[0] as any).blocks[0].block).toEqual({
      $type: "pub.leaflet.blocks.membersOnlyDelimiter",
      audience: { $type: "pub.leaflet.audience#paid" },
    });
  });

  it("writes an early-access gate's widerReleaseAt from publishedAt", async () => {
    const str = (entity: string, attribute: Attribute, value: string) =>
      fact({ entity, attribute, data: { type: "string", value } } as Omit<
        Fact<Attribute>,
        "id"
      >);
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
      child("page", "gate", "a0"),
      block("gate", "members-only-delimiter"),
      str("gate", "block/members-only-audience", "paid"),
      str("gate", "block/members-only-wider-release-timeline", "week"),
      fact({
        entity: "gate",
        attribute: "block/members-only-wider-release-audience",
        data: { type: "audience-union", value: { audience: "subscribers" } },
      }),
    ];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      publishedAt: "2026-01-01T00:00:00.000Z",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    expect((pages[0] as any).blocks[0].block).toEqual({
      $type: "pub.leaflet.blocks.membersOnlyDelimiter",
      audience: { $type: "pub.leaflet.audience#paid" },
      widerReleaseAt: "2026-01-08T00:00:00.000Z",
      widerReleaseAudience: {
        $type: "pub.leaflet.audience#subscribers",
      },
    });
  });

  it("publishes only the theme colors a page overrides", async () => {
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
      fact({
        entity: "page",
        attribute: "theme/card-background",
        data: { type: "color", value: "0, 0%, 100%, 0.5" },
      }),
      fact({
        entity: "page",
        attribute: "theme/accent-background",
        data: { type: "color", value: "0, 100%, 100%, 1" },
      }),
    ];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    expect(pages[0].theme).toEqual({
      $type: "pub.leaflet.theme.page",
      pageBackground: {
        $type: "pub.leaflet.theme.color#rgba",
        r: 255,
        g: 255,
        b: 255,
        a: 50,
      },
      accentBackground: {
        $type: "pub.leaflet.theme.color#rgb",
        r: 255,
        g: 0,
        b: 0,
      },
    });
  });

  it("publishes a page's dark colors", async () => {
    let dark = [
      "theme/dark-card-background",
      "theme/dark-primary",
      "theme/dark-accent-background",
      "theme/dark-accent-text",
    ] as const;
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
      ...dark.map((attribute) =>
        fact({
          entity: "page",
          attribute,
          data: { type: "color", value: "0, 0%, 0%, 1" },
        }),
      ),
    ];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    let black = {
      $type: "pub.leaflet.theme.color#rgb",
      r: 0,
      g: 0,
      b: 0,
    };
    expect(pages[0].theme?.dark).toEqual({
      $type: "pub.leaflet.theme.page#dark",
      pageBackground: {
        ...black,
        $type: "pub.leaflet.theme.color#rgba",
        a: 100,
      },
      primary: black,
      accentBackground: black,
      accentText: black,
    });
  });

  it("omits the page theme when a page overrides nothing", async () => {
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
    ];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    expect(pages[0]).not.toHaveProperty("theme");
  });

  it("publishes a canvas page's background image and pattern", async () => {
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
      fact({
        entity: "page",
        attribute: "page/type",
        data: { type: "page-type-union", value: "canvas" },
      }),
      fact({
        entity: "page",
        attribute: "canvas/background-pattern",
        data: { type: "canvas-pattern-union", value: "plain" },
      }),
      fact({
        entity: "page",
        attribute: "theme/card-background-image",
        data: {
          type: "image",
          src: "https://example.com/bg.png",
          fallback: "",
          width: 1200,
          height: 1200,
        },
      }),
      fact({
        entity: "page",
        attribute: "theme/card-background-image-repeat",
        data: { type: "number", value: 320.7 },
      }),
      fact({
        entity: "page",
        attribute: "theme/card-background-image-opacity",
        data: { type: "number", value: 0.5 },
      }),
    ];
    let uploaded: string[] = [];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      hooks: {
        uploadImage: async (src) => {
          uploaded.push(src);
          return { ref: { $link: src } } as any;
        },
        uploadPoll: null,
      },
    });
    expect(uploaded).toEqual(["https://example.com/bg.png"]);
    expect(pages[0]).toMatchObject({
      $type: "pub.leaflet.pages.canvas",
      pattern: "plain",
      background: {
        $type: "pub.leaflet.pages.canvas#background",
        image: { ref: { $link: "https://example.com/bg.png" } },
        width: 320,
        opacity: 50,
      },
    });
  });

  it("publishes an embedded canvas as a block referencing its sized canvas page", async () => {
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
      child("page", "embedded-canvas", "a0"),
      block("embedded-canvas", "embedded-canvas"),
      fact({
        entity: "embedded-canvas",
        attribute: "block/card",
        data: { type: "reference", value: "canvasPage" },
      }),
      fact({
        entity: "embedded-canvas",
        attribute: "image/alt",
        data: { type: "string", value: "A sketch of a cat" },
      }),
      fact({
        entity: "canvasPage",
        attribute: "page/type",
        data: { type: "page-type-union", value: "canvas" },
      }),
      fact({
        entity: "canvasPage",
        attribute: "canvas/fixed-width",
        data: { type: "number", value: 624 },
      }),
      fact({
        entity: "canvasPage",
        attribute: "canvas/fixed-height",
        data: { type: "number", value: 240.5 },
      }),
    ];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    expect(pages.map((p) => p.id)).toEqual(["page", "canvasPage"]);
    expect(pages[0].blocks[0].block).toEqual({
      $type: "pub.leaflet.blocks.embeddedCanvas",
      id: "canvasPage",
      alt: "A sketch of a cat",
    });
    expect(pages[1]).toMatchObject({
      $type: "pub.leaflet.pages.canvas",
      width: 624,
      height: 240,
      blocks: [],
    });
  });

  it("publishes a canvas group as a linear document canvas block", async () => {
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
      fact({
        entity: "page",
        attribute: "page/type",
        data: { type: "page-type-union", value: "canvas" },
      }),
      fact({
        entity: "page",
        attribute: "canvas/block",
        data: {
          type: "spatial-reference",
          value: "group",
          position: { x: 10.4, y: 20.6 },
        },
      }),
      block("group", "group"),
      fact({
        entity: "group",
        attribute: "canvas/block/width",
        data: { type: "number", value: 400 },
      }),
      child("group", "second", "a1"),
      child("group", "first", "a0"),
      block("first", "heading"),
      block("second", "horizontal-rule"),
      fact({
        entity: "page",
        attribute: "canvas/block",
        data: {
          type: "spatial-reference",
          value: "empty",
          position: { x: 0, y: 0 },
        },
      }),
      block("empty", "group"),
    ];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    expect(pages).toHaveLength(1);
    expect(pages[0].$type).toBe("pub.leaflet.pages.canvas");
    expect(pages[0].blocks).toEqual([
      {
        $type: "pub.leaflet.pages.canvas#block",
        x: 10,
        y: 20,
        width: 400,
        block: {
          $type: "pub.leaflet.pages.linearDocument",
          blocks: [
            expect.objectContaining({
              block: expect.objectContaining({
                $type: "pub.leaflet.blocks.header",
              }),
            }),
            expect.objectContaining({
              block: { $type: "pub.leaflet.blocks.horizontalRule" },
            }),
          ],
        },
      },
    ]);
  });

  it("publishes the alignment of a lone canvas text block", async () => {
    let canvasBlock = (value: string, x: number) =>
      fact({
        entity: "page",
        attribute: "canvas/block",
        data: { type: "spatial-reference", value, position: { x, y: 0 } },
      });
    let aligned = (entity: string) =>
      fact({
        entity,
        attribute: "block/text-alignment",
        data: { type: "text-alignment-type-union", value: "center" },
      });
    let facts = [
      fact({
        entity: "root",
        attribute: "root/page",
        data: { type: "ordered-reference", value: "page", position: "a0" },
      }),
      fact({
        entity: "page",
        attribute: "page/type",
        data: { type: "page-type-union", value: "canvas" },
      }),
      canvasBlock("heading", 0),
      block("heading", "heading"),
      aligned("heading"),
      canvasBlock("rule", 100),
      block("rule", "horizontal-rule"),
      aligned("rule"),
    ];
    let { pages } = await processBlocksToPages({
      facts,
      root_entity: "root",
      hooks: { uploadImage: async () => undefined, uploadPoll: null },
    });
    expect(pages[0].blocks).toEqual([
      expect.objectContaining({
        block: expect.objectContaining({ $type: "pub.leaflet.blocks.header" }),
        alignment: "lex:pub.leaflet.pages.linearDocument#textAlignCenter",
      }),
      expect.not.objectContaining({ alignment: expect.anything() }),
    ]);
  });
});
