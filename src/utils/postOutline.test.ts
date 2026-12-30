import { describe, expect, it } from "vitest";
import type {
  PubLeafletPagesCanvas,
  PubLeafletPagesLinearDocument,
} from "lexicons/api";
import { countWords, outlineDepths, postOutline } from "./postOutline";

type Block = PubLeafletPagesLinearDocument.Block;
const block = (type: string, props: object) =>
  ({
    $type: "pub.leaflet.pages.linearDocument#block",
    block: { $type: `pub.leaflet.blocks.${type}`, ...props },
  }) as Block;
const heading = (plaintext: string, level = 1) =>
  block("header", { plaintext, level });
const text = (plaintext: string) => block("text", { plaintext });
const words = (n: number) => text("word ".repeat(n));
const pageLink = (id: string) => block("page", { id });

const page = (id: string, ...blocks: Block[]) =>
  ({
    $type: "pub.leaflet.pages.linearDocument",
    id,
    blocks,
  }) as PubLeafletPagesLinearDocument.Main;

const entriesOf = (outline: ReturnType<typeof postOutline>, pageId?: string) =>
  outline
    ?.get(pageId)
    ?.entries.map((e) => [e.type === "page" ? e.pageId : `#${e.id}`, e.depth]);

describe("outlineDepths", () => {
  it("nests by level, one step at a time", () => {
    expect(outlineDepths([1, 2, 3, 2, 1])).toEqual([0, 1, 2, 1, 0]);
    expect(outlineDepths([1, 4, 2, 4])).toEqual([0, 1, 1, 2]);
  });
  it("starts at the left whatever level the page opens with", () => {
    expect(outlineDepths([3, 3, 1, 2])).toEqual([0, 0, 0, 1]);
  });
  it("puts items without a level under the heading before them", () => {
    expect(outlineDepths([undefined, 1, undefined, 2, undefined])).toEqual([
      0, 0, 1, 1, 2,
    ]);
  });
});

describe("countWords", () => {
  it("counts spaced and unspaced scripts", () => {
    expect(countWords("It’s well-known — really.")).toBe(3);
    expect(countWords("日本語の見出し")).toBe(4);
    expect(countWords("  ")).toBe(0);
  });
});

describe("postOutline", () => {
  let headings = [heading("One"), heading("Two", 2), heading("Three")];

  it("lists a long page's headings under their rendered anchors", () => {
    let outline = postOutline([page("main", ...headings, words(700))], "Post");
    expect(outline?.get(undefined)).toEqual({
      title: "Post",
      entries: [
        { type: "section", id: "one", text: "One", depth: 0 },
        { type: "section", id: "two", text: "Two", depth: 1 },
        { type: "section", id: "three", text: "Three", depth: 0 },
      ],
    });
  });

  it("is absent on short posts and posts with little to list", () => {
    expect(postOutline([page("main", ...headings, words(9))], "")).toBeNull();
    expect(
      postOutline([page("main", ...headings.slice(1), words(700))], ""),
    ).toBeNull();
    expect(postOutline([], "")).toBeNull();
  });

  it("leaves out headings inside lists", () => {
    let list = block("unorderedList", {
      children: [{ content: heading("Three").block }],
    });
    expect(
      postOutline(
        [page("main", ...headings.slice(0, 2), list, words(700))],
        "",
      ),
    ).toBeNull();
  });

  it("lists subpages where they're linked, each with its own outline", () => {
    let outline = postOutline(
      [
        page("main", pageLink("a"), heading("One"), pageLink("b")),
        page("a", text("Plain opening"), heading("In a"), words(700)),
        page("b", heading("Named b"), heading("In b", 2), pageLink("c")),
        page("c", words(1)),
      ],
      "Post",
    );
    expect(entriesOf(outline)).toEqual([
      ["a", 0],
      ["#one", 0],
      ["b", 1],
    ]);
    expect(outline?.get("a")?.title).toBe("Plain opening");
    expect(entriesOf(outline, "a")).toEqual([["#in-a", 0]]);
    expect(outline?.get("b")?.title).toBe("Named b");
    expect(entriesOf(outline, "b")).toEqual([
      ["#in-b", 0],
      ["c", 1],
    ]);
    expect(outline?.get("c")?.parent?.pageId).toBe("b");
    expect(outline?.get("b")?.parent).toBe(outline?.get(undefined));
  });

  it("copes with missing, repeated and circular page links", () => {
    let outline = postOutline(
      [
        page("main", ...headings, pageLink("a"), pageLink("a"), pageLink("x")),
        page("a", pageLink("a"), words(700)),
        page("unlinked", heading("Nope")),
      ],
      "",
    );
    expect(entriesOf(outline)).toHaveLength(4);
    expect([...outline!.keys()]).toEqual([undefined, "a"]);
    expect(outline?.get("a")?.parent?.pageId).toBeUndefined();
  });

  it("lists only the linked pages of a canvas", () => {
    let canvas = {
      $type: "pub.leaflet.pages.canvas",
      id: "main",
      blocks: [heading("On canvas"), pageLink("a")].map(({ block }, y) => ({
        $type: "pub.leaflet.pages.canvas#block",
        block,
        x: 0,
        y,
        width: 100,
      })),
    } as PubLeafletPagesCanvas.Main;
    let outline = postOutline(
      [canvas, page("a", ...headings, words(700))],
      "Post",
    );
    expect(entriesOf(outline)).toEqual([["a", 0]]);
    expect(entriesOf(outline, "a")).toHaveLength(2);
  });
});
