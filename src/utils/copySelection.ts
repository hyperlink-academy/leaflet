import { getBlocksAsHTML } from "src/utils/getBlocksAsHTML";
import { htmlToMarkdown } from "src/htmlMarkdownParsers";
import { Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import { Block } from "components/Blocks/Block";
import { flushPendingTextWrites } from "components/Blocks/TextBlock/useCollabText";
import { callRPC } from "app/api/rpc/client";
import { getDocumentURL, getPublicationURL } from "./getPublicationURL";
import {
  clipboardBlockSelector,
  clipboardSelectionAttribute,
  webClipboardURL,
  type ClipboardConfig,
} from "./paste/clipboardBlocks";

export type ClipboardSource = {
  publication?: string;
  publishedPageURL?: (id: string) => string | undefined;
};

function tableTSV(html: string) {
  const table = new DOMParser()
    .parseFromString(html, "text/html")
    .querySelector("table");
  if (!table) return "";
  for (const br of table.querySelectorAll("br")) br.replaceWith("\n");
  return Array.from(table.rows, (row) =>
    Array.from(row.cells, (cell) => {
      const value = cell.textContent ?? "";
      return /["\t\r\n]/.test(value)
        ? `"${value.replaceAll('"', '""')}"`
        : value;
    }).join("\t"),
  ).join("\n");
}

export async function copySelection(
  rep: Replicache<ReplicacheMutators>,
  sortedSelection: Block[],
  source?: ClipboardSource,
) {
  // Start the clipboard write during the user gesture. Safari can reject it
  // after a Replicache read even if the handler started from a click.
  const html = flushPendingTextWrites()
    .then(() => getBlocksAsHTML(rep, sortedSelection))
    .then((parts) => addClipboardLinks(parts.join("\n"), source));
  const formats: Record<string, Promise<Blob>> = {
    "text/html": html.then((value) => new Blob([value], { type: "text/html" })),
    "text/plain": html.then(
      (value) => new Blob([htmlToMarkdown(value)], { type: "text/plain" }),
    ),
  };
  const tsv = "text/tab-separated-values";
  if (sortedSelection.length === 1 && sortedSelection[0].type === "table") {
    const type = [tsv, `web ${tsv}`].find((type) =>
      ClipboardItem.supports?.(type),
    );
    if (type)
      formats[type] = html.then(
        (value) => new Blob([tableTSV(value)], { type: tsv }),
      );
  }
  await navigator.clipboard.write([new ClipboardItem(formats)]);
}

async function addClipboardLinks(html: string, source?: ClipboardSource) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const posts = new Map<string, Element[]>();
  const publications = new Map<string, Element[]>();
  for (const block of doc.body.querySelectorAll(clipboardBlockSelector)) {
    const type = block.getAttribute("data-leaflet-block");
    if (
      type !== "standard-site-post" &&
      type !== "standard-site-publication" &&
      type !== "members-only-delimiter" &&
      type !== "reply" &&
      type !== "questions"
    )
      continue;
    const config: ClipboardConfig = JSON.parse(
      block.getAttribute("data-leaflet-config")!,
    );
    if (
      type === "members-only-delimiter" ||
      type === "reply" ||
      type === "questions"
    ) {
      config.publication = source?.publication;
      block.setAttribute("data-leaflet-config", JSON.stringify(config));
      continue;
    }
    const reference = config.facts.find(
      (fact) => fact.attribute === `block/${type}`,
    )?.data;
    if (reference?.type !== "string" || !reference.value) continue;
    const uri = reference.value;
    const targets = type === "standard-site-post" ? posts : publications;
    targets.set(uri, [...(targets.get(uri) ?? []), block]);
  }
  const setLink = (
    blocks: Element[] | undefined,
    target: string,
    title?: string,
  ) => {
    const href = webClipboardURL(
      target.startsWith("/") ? new URL(target, location.origin).href : target,
    );
    if (!href) return;
    for (const block of blocks ?? []) {
      const link = doc.createElement("a");
      link.href = href;
      link.textContent = title || href;
      block.replaceChildren(link);
    }
  };
  const batches = (targets: Map<string, Element[]>) => {
    const uris = [...targets.keys()];
    return Array.from({ length: Math.ceil(uris.length / 100) }, (_, i) =>
      uris.slice(i * 100, i * 100 + 100),
    );
  };
  for (const page of doc.body.querySelectorAll(
    "div[data-entityid][data-facts]",
  )) {
    if (source?.publication)
      page.setAttribute("data-leaflet-publication", source.publication);
    if (page.querySelector("a")) continue;
    const id = page.getAttribute("data-entityid");
    const url = id && source?.publishedPageURL?.(id);
    if (url) setLink([page], url, page.textContent ?? undefined);
  }
  // Resolution happens outside the Replicache read transaction. A failed
  // preview lookup still leaves the native block available for internal paste.
  await Promise.allSettled([
    ...batches(posts).map(async (uris) => {
      const response = await callRPC("get_standard_site_posts", { uris });
      for (const post of response?.result.posts ?? [])
        setLink(
          posts.get(post.uri),
          getDocumentURL(post.record, post.uri, post.publication),
          post.record.title,
        );
    }),
    ...batches(publications).map(async (uris) => {
      const response = await callRPC("get_standard_site_publications", {
        uris,
      });
      for (const pub of response?.result.publications ?? [])
        setLink(
          publications.get(pub.uri),
          getPublicationURL(pub),
          pub.record?.name,
        );
    }),
  ]);
  const selection = doc.createElement("div");
  selection.setAttribute(clipboardSelectionAttribute, "1");
  while (doc.body.firstChild) selection.appendChild(doc.body.firstChild);
  return selection.outerHTML;
}
