import { DOMParser as ProsemirrorDOMParser } from "prosemirror-model";
import type { Node as ProsemirrorNode } from "prosemirror-model";
import { generateNKeysBetween } from "fractional-indexing";
import { v7 } from "uuid";
import { prosemirrorToYDoc } from "y-prosemirror";
import * as Y from "yjs";
import * as base64 from "base64-js";
import { isPageLinkDisplay } from "src/utils/pageLinkDisplay";
import { isBskyPostView } from "src/utils/bskyPostView";
import {
  isAudienceBlock,
  normalizeClipboardAudiences,
} from "./clipboardAudiences";
import {
  blueskyPostURI,
  blueskyPostURIFromThread,
} from "src/utils/blueskyPostReference";
import { multiBlockSchema, schema } from "components/Blocks/TextBlock/schema";
import type { Fact } from "src/replicache";
import type { FactInput } from "src/replicache/mutations";
import type { FilterAttributes } from "src/replicache/attributes";
import { buildTableGraph } from "src/replicache/table";
import { parseTableElement, type TableImport } from "./tableClipboard";
import {
  clipboardBlockAttributes,
  clipboardBlockSelector,
  clipboardChildren,
  isClipboardBlockType,
  readClipboardFacts,
  type ClipboardConfig,
} from "./clipboardBlocks";
import {
  mergeAndNestFlattenedLists,
  normalizePastedHTML,
} from "./normalizePastedHTML";

const parser = ProsemirrorDOMParser.fromSchema(schema);

export type BlockType = Fact<"block/type">["data"]["value"];

export type BuiltBlock = {
  entityID: string;
  parent: string;
  type: BlockType;
  facts: FactInput[];
  parsedContent?: ProsemirrorNode;
};

export type ImageRefetchTask = {
  url: string;
  entityID: string;
  attribute: keyof FilterAttributes<{ type: "image" }>;
};

export type BuildResult = {
  blocks: BuiltBlock[];
  extraEntities: Array<{ entityID: string; permission_set: string }>;
  imageTasks: ImageRefetchTask[];
  skipped: BlockType[];
  blueskyPosts: { entityID: string; uri: string }[];
  tableTooLarge?: boolean;
};

const emptyBuildResult = (): BuildResult => ({
  blocks: [],
  extraEntities: [],
  imageTasks: [],
  skipped: [],
  blueskyPosts: [],
});

export type ClipboardDestination = {
  canvas?: boolean;
  publication?: string;
  publicationPage?: boolean;
  tierIds?: readonly string[];
  membersOnly?: {
    defaultAudience: "paid" | "subscribers";
    tierIds: string[];
  };
};

type BuildOptions = {
  parent: string;
  permission_set: string;
  destination?: ClipboardDestination;
  listStyle?: "ordered" | "unordered";
  listStart?: number;
};

function integerAttribute(el: Element, name: string): number | undefined {
  const value = el.getAttribute(name)?.trim();
  if (!value || !/^[+-]?\d+$/.test(value)) return;
  const number = Number(value);
  if (Number.isSafeInteger(number)) return number;
}

function mergeInto(target: BuildResult, source: BuildResult) {
  target.blocks.push(...source.blocks);
  target.extraEntities.push(...source.extraEntities);
  target.imageTasks.push(...source.imageTasks);
  target.skipped.push(...source.skipped);
  target.blueskyPosts.push(...source.blueskyPosts);
  if (source.tableTooLarge) target.tableTooLarge = true;
}

// Parse a clipboard text/html payload into the block-level elements the block
// builder consumes. Also normalizes the quirks of the word processors people
// actually paste from — see normalizePastedHTML.
export function parsePasteHTMLToElements(html: string): HTMLElement[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  // see stripCommentMarks — this path parses clipboard HTML itself, so the
  // comment-anchor markup is stripped here instead
  for (const anchor of doc.querySelectorAll("span.comment-anchor")) {
    anchor.classList.remove("comment-anchor");
    anchor.removeAttribute("data-comment-id");
  }
  normalizePastedHTML(doc.body);
  return mergeAndNestFlattenedLists(flattenHTMLToTextBlocks(doc.body));
}

export function buildBlocksFromElements(
  children: Element[],
  opts: BuildOptions,
): BuildResult {
  const result = emptyBuildResult();
  for (const child of children) {
    const next = buildBlockFromHTML(child, opts);
    mergeInto(result, next);
    if (next.blocks.some((b) => b.type === "members-only-delimiter"))
      opts = {
        ...opts,
        destination: { ...opts.destination, membersOnly: undefined },
      };
  }
  return result;
}

// Full clipboard-HTML → BuildResult pipeline. The paste handler parses and
// builds in two steps (it inspects the elements first); tests drive this.
export function buildBlocksFromPasteHTML(
  html: string,
  opts: BuildOptions,
): BuildResult {
  return buildBlocksFromElements(parsePasteHTMLToElements(html), opts);
}

export function buildTableBlock(
  grid: TableImport,
  { parent, permission_set }: { parent: string; permission_set: string },
): BuildResult {
  const result = emptyBuildResult();
  if (grid === "too-large") return { ...result, tableTooLarge: true };
  if (!grid) return result;
  const entityID = v7();
  const axis = () => ({ entityID: v7(), factID: v7() });
  const graph = buildTableGraph({
    ...grid,
    table: entityID,
    rows: Array.from({ length: grid.values.length }, axis),
    columns: Array.from({ length: grid.values[0].length }, axis),
  });
  result.blocks.push({
    entityID,
    parent,
    type: "table",
    facts: [
      {
        entity: entityID,
        attribute: "block/type",
        data: { type: "block-type-union", value: "table" },
      },
      ...graph.facts,
    ],
  });
  result.extraEntities.push(
    ...graph.entities.map((entityID) => ({ entityID, permission_set })),
  );
  return result;
}

function buildBlockFromHTML(child: Element, opts: BuildOptions): BuildResult {
  const { parent, permission_set, listStyle } = opts;
  const result = emptyBuildResult();
  const copiedType = child.getAttribute("data-leaflet-block");
  if (child.tagName === "DIV" && isClipboardBlockType(copiedType))
    return buildClipboardBlock(child as HTMLElement, copiedType, opts);
  const legacyType = child.getAttribute("data-type");
  const legacyURI = child.getAttribute("data-uri");
  if (
    child.tagName === "DIV" &&
    legacyURI &&
    (legacyType === "standard-site-post" ||
      legacyType === "standard-site-publication")
  ) {
    const element = child.cloneNode(false) as HTMLElement;
    element.setAttribute(
      "data-leaflet-config",
      JSON.stringify({
        facts: [
          {
            attribute: `block/${legacyType}`,
            data: { type: "string", value: legacyURI },
          },
        ],
      }),
    );
    return buildClipboardBlock(element, legacyType, opts);
  }

  if (child.tagName === "TABLE")
    return buildTableBlock(parseTableElement(child as HTMLTableElement), opts);

  if (child.tagName === "UL" || child.tagName === "OL") {
    const childListStyle = child.tagName === "OL" ? "ordered" : "unordered";
    for (const [index, c] of Array.from(child.children).entries()) {
      mergeInto(
        result,
        buildBlockFromHTML(c, {
          ...opts,
          listStyle: childListStyle,
          listStart:
            childListStyle === "ordered" && index === 0
              ? integerAttribute(child, "start")
              : undefined,
        }),
      );
    }
    return result;
  }

  // Initial type from tagName; may be overridden below.
  let baseType: BlockType | null;
  let headingLevel: number | null = null;
  switch (child.tagName) {
    case "BLOCKQUOTE":
      baseType = "blockquote";
      break;
    case "LI":
    case "SPAN":
      baseType = "text";
      break;
    case "PRE":
      baseType = "code";
      break;
    case "P":
      baseType = "text";
      break;
    case "H1":
      baseType = "heading";
      headingLevel = 1;
      break;
    case "H2":
      baseType = "heading";
      headingLevel = 2;
      break;
    case "H3":
      baseType = "heading";
      headingLevel = 3;
      break;
    // Leaflet only has three heading levels; deeper headings clamp to the
    // smallest rather than being dropped on the floor.
    case "H4":
    case "H5":
    case "H6":
      baseType = "heading";
      headingLevel = 3;
      break;
    case "DIV":
      baseType = "card";
      break;
    case "IMG":
      baseType = "image";
      break;
    // The flattener coalesces plain links into the surrounding text block as an
    // inline mark, so the only <a> that reaches here as a block is a button.
    case "A":
      baseType =
        child.getAttribute("data-type") === "button" &&
        child.getAttribute("href")
          ? "button"
          : null;
      break;
    case "HR":
      baseType = "horizontal-rule";
      break;
    default:
      baseType = null;
  }
  if (!baseType) return result;

  // Special DIV variants determine final type.
  const isMath = child.tagName === "DIV" && !!child.getAttribute("data-tex");
  const isBlueskyPost =
    child.tagName === "DIV" && !!child.getAttribute("data-bluesky-post");
  const isCardPaste =
    child.tagName === "DIV" && !!child.getAttribute("data-entityid");

  let finalType: BlockType = baseType;
  if (isMath) finalType = "math";
  else if (isBlueskyPost) finalType = "bluesky-post";
  else if (isCardPaste && child.getAttribute("data-type") === "embedded-canvas")
    finalType = "embedded-canvas";

  const entityID = v7();
  const facts: FactInput[] = [];
  let parsedContent: ProsemirrorNode | undefined;

  facts.push({
    entity: entityID,
    attribute: "block/type",
    data: { type: "block-type-union", value: finalType },
  });

  if (finalType === "heading" && headingLevel) {
    facts.push({
      entity: entityID,
      attribute: "block/heading-level",
      data: { type: "number", value: headingLevel },
    });
  }

  const textWrapper = child.tagName === "LI" ? child.firstElementChild : null;
  const alignment =
    child.getAttribute("data-alignment") ??
    textWrapper?.getAttribute("data-alignment");
  if (
    alignment === "right" ||
    alignment === "left" ||
    alignment === "center" ||
    alignment === "justify"
  ) {
    facts.push({
      entity: entityID,
      attribute: "block/text-alignment",
      data: {
        type: "text-alignment-type-union",
        value: alignment,
      },
    });
  }

  const textSize =
    child.getAttribute("data-text-size") ??
    textWrapper?.getAttribute("data-text-size");
  if (textSize && ["default", "small", "large"].includes(textSize)) {
    facts.push({
      entity: entityID,
      attribute: "block/text-size",
      data: {
        type: "text-size-union",
        value: textSize as "default" | "small" | "large",
      },
    });
  }

  // block/text — Yjs-encode parsed content for text-ish blocks only.
  if (
    (finalType === "text" ||
      finalType === "heading" ||
      finalType === "blockquote") &&
    child.tagName !== "PRE"
  ) {
    // Footnote refs (spans carrying their definition's HTML, marked by
    // normalizePastedHTML) each get their own entity holding the definition as
    // block/text, plus a block/footnote reference on this block, ordered by
    // appearance. Giving the span the schema's footnote shape makes
    // parser.parse below emit a footnote node pointing at the minted entity.
    const footnoteRefs = (
      Array.from(
        child.querySelectorAll("span[data-footnote-def]"),
      ) as HTMLElement[]
    ).filter((ref) => {
      // A ref inside a nested list belongs to the nested item's own block
      // (built recursively), not to the LI whose subtree it happens to sit in.
      const list = ref.closest("ul, ol");
      return !list || !child.contains(list);
    });
    const footnotePositions = generateNKeysBetween(
      null,
      null,
      footnoteRefs.length,
    );
    footnoteRefs.forEach((ref, i) => {
      const footnoteEntityID = v7();
      ref.className = "footnote-ref";
      ref.setAttribute("data-footnote-id", footnoteEntityID);
      result.extraEntities.push({
        entityID: footnoteEntityID,
        permission_set,
      });
      facts.push({
        // block/footnote is cardinality-many: without a caller-generated id
        // the client and server mint diverging fact ids (see createFootnote).
        id: v7(),
        entity: entityID,
        attribute: "block/footnote",
        data: {
          type: "ordered-reference",
          value: footnoteEntityID,
          position: footnotePositions[i],
        },
      });
      facts.push({
        entity: footnoteEntityID,
        attribute: "block/text",
        data: {
          type: "text",
          value: encodeYJSDoc(
            parseFootnoteDefinition(ref.getAttribute("data-footnote-def")!),
          ),
        },
      });
    });
    const doc = parser.parse(child);
    parsedContent = doc;
    facts.push({
      entity: entityID,
      attribute: "block/text",
      data: { type: "text", value: encodeYJSDoc(doc) },
    });
  }

  // PRE → code body. data-lang is Leaflet's own exact language; fall back to a
  // language-* class (markdown fenced code) and then data-language.
  if (child.tagName === "PRE" && child.textContent) {
    let lang = child.getAttribute("data-lang");
    if (!lang && child.firstElementChild?.className) {
      const match =
        child.firstElementChild.className.match(/language-([\w.+-]+)/);
      if (match) lang = match[1];
    }
    if (!lang) lang = child.getAttribute("data-language") || "plaintext";
    facts.push({
      entity: entityID,
      attribute: "block/code-language",
      data: { type: "string", value: lang },
    });
    facts.push({
      entity: entityID,
      attribute: "block/code",
      // markdown→HTML wraps the body in extra blank lines; strip them so pasted
      // code doesn't gain leading/trailing empty lines.
      data: {
        type: "string",
        value: child.textContent.replace(/^\n+|\n+$/g, ""),
      },
    });
  }

  if (finalType === "button") {
    facts.push({
      entity: entityID,
      attribute: "button/text",
      data: { type: "string", value: child.textContent || "" },
    });
    facts.push({
      entity: entityID,
      attribute: "button/url",
      data: { type: "string", value: child.getAttribute("href") || "" },
    });
  }

  // IMG → placeholder + async fetch+upload
  if (child.tagName === "IMG") {
    const src = child.getAttribute("src");
    if (src) {
      result.imageTasks.push({
        url: src,
        entityID,
        attribute: "block/image",
      });
    }
    for (const [htmlAttribute, attribute] of [
      ["alt", "image/alt"],
      ["data-image-name", "image/name"],
    ] as const) {
      const value = child.getAttribute(htmlAttribute);
      if (value !== null)
        facts.push({
          entity: entityID,
          attribute,
          data: { type: "string", value },
        });
    }
    const width = Number(child.getAttribute("data-image-max-width"));
    if (Number.isFinite(width) && width > 0)
      facts.push({
        entity: entityID,
        attribute: "image/max-width",
        data: { type: "number", value: width },
      });
    const fullBleed = child.getAttribute("data-image-full-bleed");
    if (fullBleed === "true" || fullBleed === "false")
      facts.push({
        entity: entityID,
        attribute: "image/full-bleed",
        data: { type: "boolean", value: fullBleed === "true" },
      });
  }

  // DIV with data-tex → math (markdown "$$…$$" wraps the tex in newlines)
  if (isMath) {
    const tex = child.getAttribute("data-tex");
    facts.push({
      entity: entityID,
      attribute: "block/math",
      data: { type: "string", value: (tex || "").trim() },
    });
  }

  // DIV with data-bluesky-post
  if (isBlueskyPost) {
    const postData = child.getAttribute("data-bluesky-post");
    if (postData) {
      try {
        const uri = blueskyPostURIFromThread(JSON.parse(postData));
        if (uri) result.blueskyPosts.push({ entityID, uri });
      } catch {
        // Malformed bluesky-post payload — leave as a bare bluesky-post block.
      }
    }
    const view = child.getAttribute("data-view");
    if (isBskyPostView(view)) {
      facts.push({
        entity: entityID,
        attribute: "bluesky-post/view",
        data: { type: "bluesky-post-view-union", value: view },
      });
    }
  }

  // Card paste — recreate nested entities and remap references.
  if (isCardPaste) {
    const oldRootID = child.getAttribute("data-entityid") as string;
    const factsData = child.getAttribute("data-facts");
    if (factsData) {
      let cardFacts: Fact<any>[] = [];
      try {
        cardFacts = JSON.parse(factsData) as Fact<any>[];
      } catch {
        cardFacts = [];
      }
      const oldToNew = new Map<string, string>();
      const footnotesByBlock = new Map<string, Map<string, string>>();
      const audienceTypes = new Map<
        string,
        Parameters<typeof normalizeClipboardAudiences>[0]
      >();
      const audienceFacts = new Map<string, Fact<any>[]>();
      for (const f of cardFacts) {
        // A left-aligned table column has no facts of its own.
        const copied =
          f.attribute === "table/column"
            ? [f.entity, f.data.value]
            : [f.entity];
        for (const id of copied) {
          if (oldToNew.has(id)) continue;
          const newID = v7();
          oldToNew.set(id, newID);
          result.extraEntities.push({ entityID: newID, permission_set });
        }
        if (
          f.attribute === "block/type" &&
          f.data.type === "block-type-union" &&
          isAudienceBlock(f.data.value)
        )
          audienceTypes.set(f.entity, f.data.value);
      }
      for (const f of cardFacts) {
        if (
          f.attribute !== "block/footnote" ||
          f.data.type !== "ordered-reference"
        )
          continue;
        const newID = oldToNew.get(f.data.value);
        if (!newID) continue;
        const refs =
          footnotesByBlock.get(f.entity) ?? new Map<string, string>();
        refs.set(f.data.value, newID);
        footnotesByBlock.set(f.entity, refs);
      }
      for (const fact of cardFacts) {
        const newEntity = oldToNew.get(fact.entity);
        if (!newEntity) continue;
        const audienceType = audienceTypes.get(fact.entity);
        const allowed: readonly string[] = audienceType
          ? clipboardBlockAttributes[audienceType]
          : [];
        if (allowed.includes(fact.attribute)) {
          const settings = audienceFacts.get(fact.entity) ?? [];
          settings.push(fact);
          audienceFacts.set(fact.entity, settings);
          continue;
        }
        if (
          fact.attribute === "questions/answer" ||
          fact.attribute.startsWith("answer/")
        )
          continue;
        const data = { ...fact.data };
        if (
          fact.attribute === "block/bluesky-post" ||
          fact.attribute === "bluesky-post/url"
        ) {
          const uri =
            data.type === "bluesky-post"
              ? blueskyPostURIFromThread(data.value)
              : data.type === "string"
                ? blueskyPostURI(data.value)
                : undefined;
          if (uri) result.blueskyPosts.push({ entityID: newEntity, uri });
          continue;
        }
        if (
          data.type === "ordered-reference" ||
          data.type === "spatial-reference" ||
          data.type === "reference"
        ) {
          data.value = oldToNew.get(data.value) ?? data.value;
        }
        const footnotes = footnotesByBlock.get(fact.entity);
        if (
          fact.attribute === "block/text" &&
          data.type === "text" &&
          footnotes
        ) {
          data.value = rekeyFootnoteNodes(data.value, footnotes);
        }
        if (data.type === "image") {
          result.imageTasks.push({
            url: data.src,
            entityID: newEntity,
            attribute: fact.attribute,
          });
        } else {
          facts.push({
            entity: newEntity,
            attribute: fact.attribute,
            data,
            ...(fact.attribute === "block/footnote" ? { id: v7() } : {}),
          } as FactInput);
        }
      }
      const sourcePublication =
        child.getAttribute("data-leaflet-publication") ?? undefined;
      for (const [oldEntity, type] of audienceTypes) {
        const settings = readClipboardFacts(
          audienceFacts.get(oldEntity),
          clipboardBlockAttributes[type],
        );
        for (const fact of normalizeClipboardAudiences(
          type,
          settings,
          sourcePublication,
          opts.destination,
        ))
          facts.push({
            ...fact,
            entity: oldToNew.get(oldEntity)!,
            id: v7(),
          } as FactInput);
      }
      const newRootID = oldToNew.get(oldRootID);
      if (newRootID) {
        facts.push({
          entity: entityID,
          attribute: "block/card",
          data: { type: "reference", value: newRootID },
        });
      }
    }
    const alt = child.getAttribute("data-alt");
    if (alt)
      facts.push({
        entity: entityID,
        attribute: "image/alt",
        data: { type: "string", value: alt },
      });
    const display = child.getAttribute("data-display");
    if (isPageLinkDisplay(display)) {
      facts.push({
        entity: entityID,
        attribute: "page-link/display",
        data: { type: "page-link-display-union", value: display },
      });
    }
  }

  // LI metadata + nested-list children
  if (child.tagName === "LI") {
    const nestedList = Array.from(child.children)
      .flatMap((f) => flattenHTMLToTextBlocks(f as HTMLElement))
      .find((f) => f.tagName === "UL" || f.tagName === "OL");
    const checked = child.getAttribute("data-checked");
    if (checked !== null) {
      facts.push({
        entity: entityID,
        attribute: "block/check-list",
        data: { type: "boolean", value: checked === "true" },
      });
    }
    facts.push({
      entity: entityID,
      attribute: "block/is-list",
      data: { type: "boolean", value: true },
    });
    if (listStyle) {
      facts.push({
        entity: entityID,
        attribute: "block/list-style",
        data: { type: "list-style-union", value: listStyle },
      });
    }
    if (listStyle === "ordered") {
      const value = integerAttribute(child, "value") ?? opts.listStart;
      if (value !== undefined)
        facts.push({
          entity: entityID,
          attribute: "block/list-number",
          data: { type: "number", value },
        });
    }
    if (nestedList) {
      const nested = buildBlockFromHTML(nestedList, {
        ...opts,
        parent: entityID,
      });
      const nestedTopLevel = nested.blocks.filter((b) => b.parent === entityID);
      if (nestedTopLevel.length > 0) {
        const nestedPositions = generateNKeysBetween(
          null,
          null,
          nestedTopLevel.length,
        );
        nestedTopLevel.forEach((nb, i) => {
          facts.push({
            id: v7(),
            entity: entityID,
            attribute: "card/block",
            data: {
              type: "ordered-reference",
              value: nb.entityID,
              position: nestedPositions[i],
            },
          });
        });
      }
      mergeInto(result, nested);
    }
  }

  result.blocks.unshift({
    entityID,
    parent,
    type: finalType,
    facts,
    parsedContent,
  });
  return result;
}

// A packed page copies Yjs text directly. Its inline footnote nodes carry
// entity IDs inside the update, apart from the block's ordered references.
function rekeyFootnoteNodes(value: string, ids: Map<string, string>) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, base64.toByteArray(value));
    let changed = false;
    for (const node of doc
      .getXmlFragment("prosemirror")
      .querySelectorAll("footnote")) {
      if (!(node instanceof Y.XmlElement)) continue;
      const oldID = node.getAttribute("footnoteEntityID");
      const newID = oldID && ids.get(oldID);
      if (!newID) continue;
      node.setAttribute("footnoteEntityID", newID);
      changed = true;
    }
    return changed ? base64.fromByteArray(Y.encodeStateAsUpdate(doc)) : value;
  } catch {
    return value;
  } finally {
    doc.destroy();
  }
}

function buildClipboardBlock(
  element: HTMLElement,
  type: keyof typeof clipboardBlockAttributes,
  opts: BuildOptions,
): BuildResult {
  const result = emptyBuildResult();
  const { destination, parent, permission_set } = opts;
  const skip = () => {
    result.skipped.push(type);
    return result;
  };
  const groupContent = () => flattenHTMLToTextBlocks(element, true);
  if (type === "group" && !destination?.canvas)
    return buildBlocksFromElements(groupContent(), opts);
  if (
    (type === "signup" || type === "recommended-pubs") &&
    !destination?.publication
  )
    return skip();
  if (type === "posts-list" && !destination?.publicationPage) return skip();
  if (
    type === "post-header" &&
    (!destination?.canvas ||
      !destination.publication ||
      destination.publicationPage)
  )
    return skip();
  if (type === "members-only-delimiter" && !destination?.membersOnly)
    return skip();
  if (
    (type === "reply" || type === "questions") &&
    destination?.publicationPage
  )
    return skip();

  let config: Partial<ClipboardConfig>;
  try {
    config = JSON.parse(element.getAttribute("data-leaflet-config") ?? "null");
    if (!config || !Array.isArray(config.facts)) return skip();
  } catch {
    return skip();
  }
  let values = readClipboardFacts(config.facts, clipboardBlockAttributes[type]);
  if (isAudienceBlock(type))
    values = normalizeClipboardAudiences(
      type,
      values,
      config.publication,
      destination,
    );
  const entityID = v7();
  if (type === "bluesky-post") {
    const oldThread = config.facts.find(
      (f) => f?.attribute === "block/bluesky-post",
    )?.data;
    const uri =
      blueskyPostURI(config.blueskyURI) ??
      (oldThread?.type === "bluesky-post"
        ? blueskyPostURIFromThread(oldThread.value)
        : undefined);
    if (!uri) return skip();
    result.blueskyPosts.push({ entityID, uri });
  }
  const facts: FactInput[] = [
    {
      entity: entityID,
      attribute: "block/type",
      data: { type: "block-type-union", value: type },
    },
  ];
  if (
    destination?.canvas &&
    typeof config.canvasWidth === "number" &&
    Number.isFinite(config.canvasWidth) &&
    config.canvasWidth > 0
  ) {
    facts.push({
      entity: entityID,
      attribute: "canvas/block/width",
      data: { type: "number", value: config.canvasWidth },
    });
  }
  const addFacts = (
    entity: string,
    values: ReturnType<typeof readClipboardFacts>,
  ) => {
    for (const { attribute, data } of values) {
      if (data.type === "image" && attribute === "block/image") {
        result.imageTasks.push({ entityID: entity, attribute, url: data.src });
      } else {
        // Link previews use shared URL-preview storage. Drop any local image URL.
        const copiedData = { ...data };
        if (copiedData.type === "image") delete copiedData.local;
        facts.push({
          entity,
          id: v7(),
          attribute,
          data: copiedData,
        } as FactInput);
      }
    }
  };
  addFacts(entityID, values);
  if (type === "image-gallery" || type === "poll") {
    const { reference, attributes } = clipboardChildren[type];
    const children = Array.isArray(config.children) ? config.children : [];
    const positions = generateNKeysBetween(null, null, children.length);
    children.forEach((raw, i) => {
      const childFacts = readClipboardFacts(raw, attributes);
      if (!childFacts.length) return;
      const id = v7();
      result.extraEntities.push({ entityID: id, permission_set });
      facts.push({
        entity: entityID,
        id: v7(),
        attribute: reference,
        data: { type: "ordered-reference", value: id, position: positions[i] },
      });
      addFacts(id, childFacts);
    });
  } else if (type === "group") {
    const nested = buildBlocksFromElements(groupContent(), {
      ...opts,
      parent: entityID,
      destination: { ...destination, canvas: false, membersOnly: undefined },
    });
    const children = nested.blocks.filter((b) => b.parent === entityID);
    if (children.length === 0) return nested.skipped.length ? nested : skip();
    const positions = generateNKeysBetween(null, null, children.length);
    children.forEach((b, i) =>
      facts.push({
        entity: entityID,
        id: v7(),
        attribute: "card/block",
        data: {
          type: "ordered-reference",
          value: b.entityID,
          position: positions[i],
        },
      }),
    );
    mergeInto(result, nested);
  }
  result.blocks.unshift({ entityID, parent, type, facts });
  return result;
}

// A definition can hold several blocks, but a footnote's content is a single
// text block (the schema's doc holds exactly one). Parse it with the
// multi-block schema — which handles the whitespace, nesting, and marks of
// arbitrary HTML — then join the blocks' inline content with hard breaks.
const multiBlockParser = ProsemirrorDOMParser.fromSchema(multiBlockSchema);

function parseFootnoteDefinition(html: string): ProsemirrorNode {
  const container = document.createElement("div");
  container.innerHTML = html;
  const inline: any[] = [];
  multiBlockParser.parse(container).forEach((block) => {
    if (block.content.size === 0) return;
    if (inline.length > 0) inline.push({ type: "hard_break" });
    block.forEach((node) => inline.push(node.toJSON()));
  });
  return schema.nodeFromJSON({
    type: "doc",
    content: [{ type: "paragraph", content: inline }],
  });
}

function encodeYJSDoc(doc: ProsemirrorNode): string {
  const ydoc = prosemirrorToYDoc(doc, "prosemirror");
  const update = Y.encodeStateAsUpdate(ydoc);
  ydoc.destroy();
  return base64.fromByteArray(update);
}

// Block-level tags that become their own block when flattening pasted HTML.
// NOTE: inline/phrasing tags (A, SPAN, I, SUP, …) are deliberately NOT here —
// they're coalesced into the surrounding text block (see INLINE_FLATTEN_TAGS)
// so a hyperlink in flowing prose parses as an inline link mark instead of
// splitting the paragraph and becoming its own (async) link block.
const BLOCK_FLATTEN_TAGS = new Set([
  "TABLE",
  "BLOCKQUOTE",
  "P",
  "PRE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "UL",
  "OL",
  "IMG",
  "HR",
]);

// Phrasing/inline elements that stay *within* a text block rather than breaking
// the paragraph. A run of these (plus text nodes) is gathered into one <p>.
const INLINE_FLATTEN_TAGS = new Set([
  "A",
  "SPAN",
  "I",
  "B",
  "EM",
  "STRONG",
  "U",
  "S",
  "STRIKE",
  "DEL",
  "INS",
  "SUP",
  "SUB",
  "CODE",
  "MARK",
  "SMALL",
  "ABBR",
  "CITE",
  "Q",
  "TIME",
  "FONT",
  "KBD",
  "VAR",
  "SAMP",
  "BDI",
  "BDO",
  "DFN",
  "BR",
  "WBR",
]);

export function flattenHTMLToTextBlocks(
  element: HTMLElement,
  unwrapRoot = false,
): HTMLElement[] {
  const htmlBlocks: HTMLElement[] = [];

  const isSpecialBlock = (el: HTMLElement) =>
    el.matches(clipboardBlockSelector) ||
    (el.tagName === "DIV" &&
      ["standard-site-post", "standard-site-publication"].includes(
        el.getAttribute("data-type") ?? "",
      ) &&
      !!el.getAttribute("data-uri")) ||
    !!el.getAttribute("data-entityid") ||
    !!el.getAttribute("data-tex") ||
    !!el.getAttribute("data-bluesky-post");

  // A <p> that only wraps a special block (e.g. inline "$$…$$" math, which
  // markdown nests inside a paragraph) should yield the inner block rather than
  // a text block, so we recurse into it instead of pushing the <p>.
  const wrapsOnlySpecialBlock = (el: HTMLElement) =>
    el.tagName === "P" &&
    !isSpecialBlock(el) &&
    !!el.querySelector(
      `[data-tex], [data-entityid], [data-bluesky-post], ${clipboardBlockSelector}`,
    ) &&
    !Array.from(el.childNodes).some(
      (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim() !== "",
    );

  // Walk a container's children, coalescing consecutive inline content (text
  // nodes + phrasing elements) into a single <p>. This keeps inline links and
  // other marks inside one text block instead of fragmenting the paragraph.
  //
  // `wrappers` are inline ancestors we descended through (see the
  // containsBlockContent branch); each flushed run is re-wrapped in shallow
  // clones of them so their formatting survives the descent.
  function walk(container: Node, wrappers: HTMLElement[]): void {
    let inlineBuffer: Node[] = [];
    const flushInline = () => {
      if (inlineBuffer.length === 0) return;
      const p = document.createElement("p");
      let target: HTMLElement = p;
      for (const w of wrappers) {
        const clone = w.cloneNode(false) as HTMLElement;
        target.appendChild(clone);
        target = clone;
      }
      for (const n of inlineBuffer) target.appendChild(n.cloneNode(true));
      inlineBuffer = [];
      if (p.textContent && p.textContent.trim() !== "") htmlBlocks.push(p);
    };

    for (const child of Array.from(container.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        inlineBuffer.push(child);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as HTMLElement;
      // Explicit buttons keep their own block; plain links stay inline.
      const isButtonLink =
        el.tagName === "A" && el.getAttribute("data-type") === "button";

      if (
        (isSpecialBlock(el) ||
          BLOCK_FLATTEN_TAGS.has(el.tagName) ||
          isButtonLink) &&
        !wrapsOnlySpecialBlock(el)
      ) {
        flushInline();
        htmlBlocks.push(el);
      } else if (INLINE_FLATTEN_TAGS.has(el.tagName)) {
        // Google Docs wraps its whole payload in a <b style="font-weight:normal"
        // id="docs-internal-guid-…">, and wraps images in a styled <span>.
        // Buffering an inline element that contains block content would collapse
        // an entire document into one paragraph, so descend into it instead.
        if (containsBlockContent(el)) {
          flushInline();
          walk(el, [...wrappers, el]);
        } else {
          inlineBuffer.push(el);
        }
      } else {
        // Non-phrasing container (DIV, SECTION, a special-wrapping <p>, …):
        // descend so its own inline content coalesces at that level.
        flushInline();
        walk(el, wrappers);
      }
    }
    flushInline();
  }

  // A block/special element passed directly (e.g. the nested-list lookup in the
  // LI handler hands us a <ul>/<ol>) is returned as-is.
  if (
    !unwrapRoot &&
    element.nodeType === Node.ELEMENT_NODE &&
    (BLOCK_FLATTEN_TAGS.has(element.tagName) || isSpecialBlock(element))
  ) {
    return [element];
  }
  walk(element, []);
  return htmlBlocks;
}

const BLOCK_CONTENT_SELECTOR = [
  ...Array.from(BLOCK_FLATTEN_TAGS).map((t) => t.toLowerCase()),
  "div",
  "table",
  "[data-entityid]",
  "[data-tex]",
  "[data-bluesky-post]",
  clipboardBlockSelector,
].join(",");

function containsBlockContent(el: Element): boolean {
  return !!el.querySelector(BLOCK_CONTENT_SELECTOR);
}
