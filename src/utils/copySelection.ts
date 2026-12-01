import { getBlocksAsHTML } from "src/utils/getBlocksAsHTML";
import { htmlToMarkdown } from "src/htmlMarkdownParsers";
import { Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import { Block } from "components/Blocks/Block";
import { callRPC } from "app/api/rpc/client";
import { getDocumentURL, getPublicationURL } from "./getPublicationURL";
import {
  clipboardBlockSelector,
  clipboardSelectionAttribute,
  webClipboardURL,
  type ClipboardConfig,
} from "./paste/clipboardBlocks";

export async function copySelection(
  rep: Replicache<ReplicacheMutators>,
  sortedSelection: Block[],
  publication?: string,
) {
  const html = getBlocksAsHTML(rep, sortedSelection).then((blocks) =>
    addClipboardLinks(blocks.join("\n"), publication),
  );
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/html": html.then(
        (value) => new Blob([value], { type: "text/html" }),
      ),
      "text/plain": html.then(
        (value) => new Blob([htmlToMarkdown(value)], { type: "text/plain" }),
      ),
    }),
  ]);
}

async function addClipboardLinks(html: string, publication?: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const posts = new Map<string, Element[]>();
  const publications = new Map<string, Element[]>();
  for (const block of doc.body.querySelectorAll(clipboardBlockSelector)) {
    const type = block.getAttribute("data-leaflet-block");
    if (
      type !== "standard-site-post" &&
      type !== "standard-site-publication" &&
      type !== "members-only-delimiter"
    )
      continue;
    const config: ClipboardConfig = JSON.parse(
      block.getAttribute("data-leaflet-config")!,
    );
    if (type === "members-only-delimiter") {
      config.publication = publication;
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
