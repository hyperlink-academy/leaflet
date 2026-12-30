import { ReadTransaction, Replicache } from "replicache";
import type { Fact, ReplicacheMutators } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { scanIndex, scanIndexLocal } from "src/replicache/utils";
import { renderToStaticMarkup } from "react-dom/server";
import { RenderYJSFragment } from "components/Blocks/TextBlock/RenderYJSFragment";
import { Block } from "components/Blocks/Block";
import { List, parseBlocksToList } from "./parseBlocksToList";
import { getBlocksWithTypeLocal } from "src/replicache/getBlocks";
import Katex from "katex";
import { renderFootnoteDefHTML } from "./renderFootnoteDefHTML";
import {
  blueskyPostURIFromThread,
  blueskyPostWebURL,
} from "./blueskyPostReference";
import { extractTitleFromFacts } from "./extractTitleFromFacts";
import { InkSvg } from "components/Blocks/DrawingBlock/InkSvg";
import { drawingFills } from "components/Blocks/DrawingBlock/ink";
import {
  clipboardBlockAttributes,
  clipboardChildren,
  isClipboardBlockType,
  isClipboardDeadline,
  isFutureClipboardDeadline,
  webClipboardURL,
  type ClipboardConfig,
} from "./paste/clipboardBlocks";
import { loadTableFacts, readTable } from "src/replicache/table";
import { DOMSerializer, Slice } from "prosemirror-model";
import { yDocToProsemirror } from "y-prosemirror";
import * as Y from "yjs";
import { toByteArray } from "base64-js";
import { schema } from "components/Blocks/TextBlock/schema";
import {
  stripCommentMarks,
  stripFootnoteRefs,
} from "components/Blocks/TextBlock/stripCommentMarks";

function tableCellHTML(value: string) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, toByteArray(value));
    if (!doc.getXmlFragment("prosemirror").length) return "";
    const content = yDocToProsemirror(schema, doc).firstChild?.content;
    if (!content) return "";
    const slice = stripFootnoteRefs(
      stripCommentMarks(new Slice(content, 0, 0)),
    );
    const container = document.createElement("div");
    container.appendChild(
      DOMSerializer.fromSchema(schema).serializeFragment(slice.content),
    );
    return container.innerHTML;
  } finally {
    doc.destroy();
  }
}

// Definition HTML for each footnote the block owns, keyed by entity id, so the
// copied refs carry their content instead of a bare entity reference — see
// renderFootnoteDefHTML for why an id alone is a data-loss hazard.
async function getFootnoteDefs(tx: ReadTransaction, entity: string) {
  let footnotes = await scanIndex(tx).eav(entity, "block/footnote");
  if (footnotes.length === 0) return undefined;
  let defs: { [id: string]: string } = {};
  for (let f of footnotes) {
    let [text] = await scanIndex(tx).eav(f.data.value, "block/text");
    if (text) defs[f.data.value] = renderFootnoteDefHTML(text.data.value);
  }
  return defs;
}

// Only used to fill the clipboard on copy, so comment anchors are omitted
// (renderComments={false}) — see stripCommentMarks in components/Blocks/TextBlock
export async function getBlocksAsHTML(
  rep: Replicache<ReplicacheMutators>,
  selectedBlocks: Block[],
) {
  return rep?.query((tx) => renderBlocks(selectedBlocks, tx));
}

async function renderBlocks(blocks: Block[], tx: ReadTransaction) {
  let result: string[] = [];
  let parsed = parseBlocksToList(blocks);
  for (let pb of parsed) {
    if (pb.type === "block") result.push(await renderBlock(pb.block, tx));
    else {
      // Check if the first child is an ordered list
      let isOrdered = pb.children[0]?.block.listData?.listStyle === "ordered";
      let tag = isOrdered ? "ol" : "ul";
      result.push(
        `<${tag}${listStartAttribute(pb.children, isOrdered)}>${(
          await Promise.all(
            pb.children.map(async (c) => await renderList(c, tx)),
          )
        ).join("\n")}
          </${tag}>`,
      );
    }
  }
  return result;
}

async function renderList(l: List, tx: ReadTransaction): Promise<string> {
  let children = (
    await Promise.all(l.children.map(async (c) => await renderList(c, tx)))
  ).join("\n");
  let [checked] = await scanIndex(tx).eav(l.block.entityID, "block/check-list");

  // Check if nested children are ordered or unordered
  let isOrdered = l.children[0]?.block.listData?.listStyle === "ordered";
  let tag = isOrdered ? "ol" : "ul";
  const value = l.block.listData?.listStart;
  const number =
    l.block.listData?.listStyle === "ordered" && Number.isSafeInteger(value)
      ? ` value="${value}"`
      : "";

  return `<li${number}${checked ? ` data-checked="${checked.data.value}"` : ""}>${await renderBlock(l.block, tx)} ${
    l.children.length > 0
      ? `
  <${tag}${listStartAttribute(l.children, isOrdered)}>${children}</${tag}>
  `
      : ""
  }</li>`;
}

function listStartAttribute(children: List[], ordered: boolean) {
  const list = children[0]?.block.listData;
  const start = list?.displayNumber ?? list?.listStart;
  return ordered && Number.isSafeInteger(start) && start !== 1
    ? ` start="${start}"`
    : "";
}

async function getAllFacts(
  tx: ReadTransaction,
  entity: string,
  seen = new Set<string>(),
): Promise<Array<Fact<any>>> {
  if (seen.has(entity)) return [];
  seen.add(entity);
  let facts = (await scanIndex(tx).eav(entity, "")).filter(
    (f) =>
      !["questions/answer", "mailbox/draft", "mailbox/archive"].includes(
        f.attribute,
      ) &&
      !f.attribute.startsWith("comment/") &&
      f.attribute !== "block/comment",
  );
  let childFacts = (
    await Promise.all(
      facts.map((f) => {
        if (
          f.data.type === "reference" ||
          f.data.type === "ordered-reference" ||
          f.data.type === "spatial-reference"
        ) {
          return getAllFacts(tx, f.data.value, seen);
        }
        return [];
      }),
    )
  ).flat();
  return [...facts, ...childFacts];
}

function pageClipboardContents(page: string, facts: Fact<any>[]) {
  const scan = scanIndexLocal(facts);
  let title = scan.eav(page, "page/title")[0]?.data.value || "";
  if (!title) {
    try {
      title = extractTitleFromFacts(page, facts);
    } catch {}
  }
  const href = webClipboardURL(
    scan.eav(page, "page/external-url")[0]?.data.value,
  );
  return href ? <a href={href}>{title || href}</a> : title || "Untitled";
}

function packPageFacts(facts: Fact<any>[]) {
  return JSON.stringify(
    facts.flatMap((fact) => {
      if (
        isClipboardDeadline(fact.attribute) &&
        (fact.data.type !== "string" ||
          !isFutureClipboardDeadline(fact.data.value))
      )
        return [];
      if (fact.attribute !== "block/bluesky-post") return [fact];
      const uri =
        fact.data.type === "bluesky-post" &&
        blueskyPostURIFromThread(fact.data.value);
      return uri
        ? [
            {
              ...fact,
              attribute: "bluesky-post/url",
              data: { type: "string", value: uri },
            },
          ]
        : [];
    }),
  );
}

const BlockTypeToHTML: {
  [K in Fact<"block/type">["data"]["value"]]: (
    b: Block,
    tx: ReadTransaction,
    alignment?: Fact<"block/text-alignment">["data"]["value"],
  ) => Promise<React.ReactNode>;
} = {
  datetime: async (b, tx) => {
    let [date] = await scanIndex(tx).eav(b.entityID, "block/date-time");
    if (!date) return null;
    const { value, dateOnly, originalTimezone } = date.data;
    try {
      return (
        <time dateTime={value}>
          {new Intl.DateTimeFormat(undefined, {
            dateStyle: "medium",
            ...(dateOnly ? {} : { timeStyle: "short" }),
            timeZone: originalTimezone,
          }).format(new Date(value))}
        </time>
      );
    } catch {
      return <time dateTime={value}>{value}</time>;
    }
  },
  rsvp: async () => null,
  mailbox: async () => null,
  poll: async () => null,
  embed: async (b, tx) => {
    const [html] = await scanIndex(tx).eav(b.entityID, "embed/html");
    if (html) return null;
    const [url] = await scanIndex(tx).eav(b.entityID, "embed/url");
    const href = webClipboardURL(url?.data.value);
    return href ? <a href={href}>{href}</a> : null;
  },
  html: async () => null,
  signup: async () => null,
  "post-header": async () => null,
  drawing: async (b, tx) => {
    const [viewBox] = await scanIndex(tx).eav(b.entityID, "drawing/view-box");
    if (!viewBox) return null;
    const [alt] = await scanIndex(tx).eav(b.entityID, "image/alt");
    const strokes = (await scanIndex(tx).eav(b.entityID, "drawing/stroke"))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((fact) => ({ id: fact.id, stroke: fact.data.value }));
    const svg = renderToStaticMarkup(
      <InkSvg
        viewBox={viewBox.data.value}
        strokes={strokes}
        fills={drawingFills(strokes)}
      />,
    );
    return (
      <img
        src={`data:image/svg+xml,${encodeURIComponent(svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"'))}`}
        alt={alt?.data.value || "Drawing"}
        width={viewBox.data.value.width}
        height={viewBox.data.value.height}
      />
    );
  },
  table: async (b, tx) => {
    const scan = scanIndex(tx);
    const local = scanIndexLocal(
      await loadTableFacts(b.entityID, (entity) =>
        scan.eav<Attribute>(entity, "" as Attribute),
      ),
    );
    const table = readTable(b.entityID, local);
    const rendered = table.rows.map((row, i) => {
      const RowCell = i === 0 && table.header ? "th" : "td";
      return (
        <tr key={row}>
          {table.columns.map((column, j) => {
            const cell = table.cell(row, column);
            const text = cell && local.eav(cell, "block/text")[0]?.data.value;
            const alignment = table.alignments[j];
            return (
              <RowCell
                key={column}
                scope={RowCell === "th" ? "col" : undefined}
                align={alignment === "left" ? undefined : alignment}
                dangerouslySetInnerHTML={{
                  __html: text ? tableCellHTML(text) : "",
                }}
              />
            );
          })}
        </tr>
      );
    });
    return (
      <table
        data-leaflet-table="1"
        data-style={table.striped ? "striped" : undefined}
        data-borders={table.borders ? undefined : false}
      >
        {table.header && <thead>{rendered[0]}</thead>}
        <tbody>{table.header ? rendered.slice(1) : rendered}</tbody>
      </table>
    );
  },
  group: async (b, tx) => {
    let facts = await getAllFacts(tx, b.entityID);
    let html = await renderBlocks(
      getBlocksWithTypeLocal(facts, b.entityID),
      tx,
    );
    return <div dangerouslySetInnerHTML={{ __html: html.join("\n") }} />;
  },
  "bluesky-post": async (b, tx) => {
    let [post] = await scanIndex(tx).eav(b.entityID, "block/bluesky-post");
    const uri = blueskyPostURIFromThread(post?.data.value);
    if (!uri) return null;
    const href = blueskyPostWebURL(uri);
    return <a href={href}>{href}</a>;
  },
  // copySelection resolves these record references to public URLs.
  "standard-site-post": async () => null,
  "standard-site-publication": async () => null,
  math: async (b, tx, a) => {
    let [math] = await scanIndex(tx).eav(b.entityID, "block/math");
    const html = Katex.renderToString(math?.data.value || "", {
      displayMode: true,
      throwOnError: false,
      macros: {
        "\\f": "#1f(#2)",
      },
    });
    // Return the element, not renderToStaticMarkup's string — renderBlock
    // renders it once. Pre-rendering here would get escaped by that second
    // pass, so the clipboard would hold the markup as literal text and math
    // would paste as text instead of a math block.
    return (
      <div
        data-type="math"
        data-tex={math?.data.value}
        data-alignment={a}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  },
  "horizontal-rule": async () => <hr />,
  "members-only-delimiter": async () => null,
  image: async (b, tx, a) => {
    const scan = scanIndex(tx);
    const [[src], [alt], [name], [width], [fullBleed]] = await Promise.all([
      scan.eav(b.entityID, "block/image"),
      scan.eav(b.entityID, "image/alt"),
      scan.eav(b.entityID, "image/name"),
      scan.eav(b.entityID, "image/max-width"),
      scan.eav(b.entityID, "image/full-bleed"),
    ]);
    if (!src) return "";
    return (
      <img
        src={src.data.src}
        alt={alt?.data.value}
        data-alignment={a}
        data-image-name={name?.data.value}
        data-image-max-width={width?.data.value}
        data-image-full-bleed={fullBleed?.data.value}
      />
    );
  },
  "image-gallery": async (b, tx, a) => {
    let images = (await scanIndex(tx).eav(b.entityID, "gallery/image")).sort(
      (x, y) => (x.data.position > y.data.position ? 1 : -1),
    );
    let sources = await Promise.all(
      images.map(async (img) => {
        let [src] = await scanIndex(tx).eav(img.data.value, "block/image");
        let [alt] = await scanIndex(tx).eav(img.data.value, "image/alt");
        return src ? { src: src.data.src, alt: alt?.data.value } : null;
      }),
    );
    return (
      <div data-type="image-gallery">
        {sources.map((s, i) =>
          s ? <img key={i} src={s.src} alt={s.alt} /> : null,
        )}
      </div>
    );
  },
  code: async (b, tx, a) => {
    let [code] = await scanIndex(tx).eav(b.entityID, "block/code");
    let [lang] = await scanIndex(tx).eav(b.entityID, "block/code-language");
    let language = lang?.data.value;
    // data-lang preserves the exact language for Leaflet→Leaflet paste; the
    // language-* class on <code> is what htmlToMarkdown turns into a fenced
    // code block's language, so the language survives the text/plain path too.
    return (
      <pre data-lang={language}>
        <code className={language ? `language-${language}` : undefined}>
          {code?.data.value || ""}
        </code>
      </pre>
    );
  },
  button: async (b, tx, a) => {
    let [text] = await scanIndex(tx).eav(b.entityID, "button/text");
    let [url] = await scanIndex(tx).eav(b.entityID, "button/url");
    if (!text || !url) return "";
    return (
      <a href={url.data.value} data-type="button" data-alignment={a}>
        {text.data.value}
      </a>
    );
  },
  blockquote: async (b, tx, a) => {
    let [value] = await scanIndex(tx).eav(b.entityID, "block/text");
    return (
      <RenderYJSFragment
        value={value?.data.value}
        attrs={{
          "data-alignment": a,
        }}
        wrapper={"blockquote"}
        renderComments={false}
        footnoteDefs={await getFootnoteDefs(tx, b.entityID)}
      />
    );
  },
  heading: async (b, tx, a) => {
    let [value] = await scanIndex(tx).eav(b.entityID, "block/text");
    let [headingLevel] = await scanIndex(tx).eav(
      b.entityID,
      "block/heading-level",
    );
    let wrapper = ("h" + (headingLevel?.data.value || 1)) as "h1" | "h2" | "h3";
    return (
      <RenderYJSFragment
        value={value?.data.value}
        attrs={{
          "data-alignment": a,
        }}
        wrapper={wrapper}
        renderComments={false}
        footnoteDefs={await getFootnoteDefs(tx, b.entityID)}
      />
    );
  },
  link: async (b, tx, a) => {
    let [url] = await scanIndex(tx).eav(b.entityID, "link/url");
    let [title] = await scanIndex(tx).eav(b.entityID, "link/title");
    if (!url) return "";
    return (
      <a href={url.data.value} target="_blank">
        {title?.data.value || url.data.value}
      </a>
    );
  },
  card: async (b, tx, a) => {
    let [card] = await scanIndex(tx).eav(b.entityID, "block/card");
    if (!card) return "";
    let [display] = await scanIndex(tx).eav(b.entityID, "page-link/display");
    let facts = await getAllFacts(tx, card.data.value);
    return (
      <div
        data-type="card"
        data-facts={packPageFacts(facts)}
        data-entityid={card.data.value}
        data-display={display?.data.value}
      >
        {pageClipboardContents(card.data.value, facts)}
      </div>
    );
  },
  "embedded-canvas": async (b, tx) => {
    let [card] = await scanIndex(tx).eav(b.entityID, "block/card");
    if (!card) return "";
    let facts = await getAllFacts(tx, card.data.value);
    let [alt] = await scanIndex(tx).eav(b.entityID, "image/alt");
    return (
      <div
        data-type="embedded-canvas"
        data-facts={packPageFacts(facts)}
        data-entityid={card.data.value}
        data-alt={alt?.data.value || undefined}
      >
        {pageClipboardContents(card.data.value, facts)}
      </div>
    );
  },
  text: async (b, tx, a) => {
    let [value] = await scanIndex(tx).eav(b.entityID, "block/text");
    let [textSize] = await scanIndex(tx).eav(b.entityID, "block/text-size");

    return (
      <RenderYJSFragment
        value={value?.data.value}
        attrs={{
          "data-alignment": a,
          "data-text-size": textSize?.data.value,
        }}
        wrapper="p"
        renderComments={false}
        footnoteDefs={await getFootnoteDefs(tx, b.entityID)}
      />
    );
  },
  "posts-list": async () => null,
  "recommended-pubs": async () => null,
  reply: async () => null,
  questions: async () => null,
};

async function renderBlock(b: Block, tx: ReadTransaction) {
  let [alignment] = await scanIndex(tx).eav(b.entityID, "block/text-alignment");
  let toHtml = BlockTypeToHTML[b.type];
  let element = await toHtml(b, tx, alignment?.data.value);
  if (isClipboardBlockType(b.type)) {
    const attributes = clipboardBlockAttributes[b.type];
    const [width] = await scanIndex(tx).eav(b.entityID, "canvas/block/width");
    const readConfig = async (entity: string, keys: readonly Attribute[]) =>
      (
        await Promise.all(
          keys.map(async (key) =>
            (await scanIndex(tx).eav(entity, key))
              .sort((a, b) => a.id.localeCompare(b.id))
              .map(({ attribute, data }) => ({ attribute, data })),
          ),
        )
      ).flat();
    const config: ClipboardConfig = {
      facts: (await readConfig(b.entityID, attributes)).filter(
        ({ attribute, data }) =>
          !isClipboardDeadline(attribute) ||
          (data.type === "string" && isFutureClipboardDeadline(data.value)),
      ),
      canvasWidth: width?.data.value,
    };
    if (b.type === "bluesky-post") {
      const [thread] = await scanIndex(tx).eav(
        b.entityID,
        "block/bluesky-post",
      );
      config.blueskyURI = blueskyPostURIFromThread(thread?.data.value);
    }
    if (b.type === "image-gallery" || b.type === "poll") {
      const { reference, attributes } = clipboardChildren[b.type];
      const children = await scanIndex(tx).eav(b.entityID, reference);
      config.children = await Promise.all(
        children
          .sort((a, b) =>
            a.data.position < b.data.position
              ? -1
              : a.data.position > b.data.position
                ? 1
                : 0,
          )
          .map((child) => readConfig(child.data.value, attributes)),
      );
    }
    return renderToStaticMarkup(
      <div
        data-leaflet-block={b.type}
        data-leaflet-config={JSON.stringify(config)}
      >
        {element}
      </div>,
    );
  }
  return renderToStaticMarkup(element);
}
