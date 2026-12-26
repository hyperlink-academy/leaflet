import { describe, expect, it } from "vitest";
import type { PubLeafletPagesLinearDocument } from "lexicons/api";
import { pageBlocksInOrder } from "src/utils/pageBlocksInOrder";
import {
  assignAnchors,
  hasInteractiveText,
  pageHeadings,
  sectionUrl,
} from "./headingAnchors";

const heading = (plaintext: string, level = 1) => ({
  $type: "pub.leaflet.blocks.header",
  plaintext,
  level,
});

const headingsOf = (...blocks: unknown[]) =>
  pageHeadings(
    pageBlocksInOrder({
      $type: "pub.leaflet.pages.linearDocument",
      blocks: blocks.map((block) => ({
        $type: "pub.leaflet.pages.linearDocument#block",
        block,
      })),
    } as PubLeafletPagesLinearDocument.Main),
  );

describe("assignAnchors", () => {
  it("keeps the anchors already in published links", () => {
    expect(assignAnchors(["What’s new?", "Café résumé", "C++"])).toEqual([
      "whats-new",
      "caf-rsum",
      "c",
    ]);
  });

  it("numbers repeats without taking a literal heading's anchor", () => {
    expect(assignAnchors(["Notes", "Notes", "Notes 2"])).toEqual([
      "notes",
      "notes-3",
      "notes-2",
    ]);
    expect(assignAnchors(["Notes 2", "Notes", "Notes", "Notes"])).toEqual([
      "notes-2",
      "notes",
      "notes-3",
      "notes-4",
    ]);
  });

  it("names headings the ASCII slug can't", () => {
    expect(assignAnchors(["日本語の見出し", "Глава 1", "Глава 2"])).toEqual([
      "日本語の見出し",
      "глава-1",
      "глава-2",
    ]);
    expect(assignAnchors(["🌱", "???"])).toEqual(["section", "section-2"]);
  });

  it("stays clear of block positions and the page's own ids", () => {
    expect(assignAnchors(["1", "2024", "Pages"])).toEqual([
      "section-1",
      "section-2024",
      "pages-2",
    ]);
  });

  it("is unique for awkward mixtures", () => {
    let texts = [
      "Section",
      "🌱",
      "1",
      "Section 1",
      "Section 2",
      "Pages",
      "Pages 2",
    ];
    expect(new Set(assignAnchors(texts)).size).toBe(texts.length);
  });
});

describe("pageHeadings", () => {
  it("keys headings by block path and skips empty ones", () => {
    expect(
      headingsOf(heading("Intro"), heading("  "), heading("Next", 3)),
    ).toEqual([
      { id: "intro", path: "0", level: 1, text: "Intro", inList: false },
      { id: "next", path: "2", level: 3, text: "Next", inList: false },
    ]);
  });

  it("finds headings nested in lists", () => {
    let list = {
      $type: "pub.leaflet.blocks.unorderedList",
      children: [
        {
          content: heading("Intro", 2),
          orderedListChildren: { children: [{ content: heading("Deep", 3) }] },
        },
      ],
    };
    expect(
      headingsOf(heading("Intro"), list).map((h) => [h.path, h.id, h.inList]),
    ).toEqual([
      ["0", "intro", false],
      ["1.0", "intro-2", true],
      ["1.0.0", "deep", true],
    ]);
  });
});

describe("hasInteractiveText", () => {
  const facet = (type: string) => [
    {
      index: { byteStart: 0, byteEnd: 1 },
      features: [{ $type: `pub.leaflet.richtext.facet#${type}` }],
    },
  ];
  it("is true only for text that renders links or buttons", () => {
    for (let type of ["link", "didMention", "atMention", "footnote"])
      expect(hasInteractiveText(facet(type))).toBe(true);
    expect(hasInteractiveText(facet("bold"))).toBe(false);
    expect(hasInteractiveText(undefined)).toBe(false);
  });
});

describe("sectionUrl", () => {
  const origin = "https://leaflet.pub";
  it("points at the post's own site and nothing else", () => {
    expect(
      sectionUrl("https://blog.example/my-post?ref=x", { id: "notes" }, origin),
    ).toBe("https://blog.example/my-post#notes");
    expect(
      sectionUrl("/lish/did/pub/abc", { id: "notes", pageId: "sub" }, origin),
    ).toBe("https://leaflet.pub/lish/did/pub/abc?page=sub#notes");
  });
});
