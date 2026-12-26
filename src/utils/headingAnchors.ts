import {
  PubLeafletBlocksHeader,
  PubLeafletBlocksOrderedList,
  PubLeafletBlocksUnorderedList,
  PubLeafletRichtextFacet,
} from "lexicons/api";
import type { IndexedBlock } from "src/utils/pageBlocksInOrder";
import { slugify } from "src/utils/slugify";

export type PageHeading = {
  // The element id and URL fragment the heading renders under.
  id: string;
  // The heading's block index path, joined the way `data-index` is.
  path: string;
  level: number;
  text: string;
  inList: boolean;
};

// Element ids the published page itself renders with.
const RESERVED_IDS = [
  "pages",
  "page-carousel",
  "post-header",
  "interaction-drawer",
];

// Bare numbers are the positional ids of top-level blocks.
const isBlockPosition = (slug: string) => /^\d+$/.test(slug);

function unicodeSlug(text: string) {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Published links already point at plain slugify() output, so anything it
// names usefully keeps that name.
function baseAnchor(text: string) {
  let slug = slugify(text);
  if (!slug || isBlockPosition(slug)) slug = unicodeSlug(text);
  if (!slug) return "section";
  return isBlockPosition(slug) ? `section-${slug}` : slug;
}

// Every base name is claimed before any suffix is handed out, so a repeated
// "Notes" can't take the anchor of a heading actually called "Notes 2".
export function assignAnchors(texts: string[]): string[] {
  let bases = texts.map(baseAnchor);
  let taken = new Set([...RESERVED_IDS, ...bases]);
  let used = new Set(RESERVED_IDS);
  return bases.map((base) => {
    let id = base;
    for (let n = 2; used.has(id) || (id !== base && taken.has(id)); n++)
      id = `${base}-${n}`;
    used.add(id);
    return id;
  });
}

type ListItem = {
  content: unknown;
  children?: ListItem[];
  orderedListChildren?: { children: ListItem[] };
  unorderedListChildren?: { children: ListItem[] };
};

// A page's non-empty headings in reading order, with the anchors they render
// under. Pure in the page's blocks, so every caller agrees on the ids.
export function pageHeadings(blocks: IndexedBlock[]): PageHeading[] {
  let headings: Omit<PageHeading, "id">[] = [];
  let visit = (block: unknown, index: number[], inList: boolean) => {
    if (PubLeafletBlocksHeader.isMain(block)) {
      let { plaintext, level } = block as PubLeafletBlocksHeader.Main;
      if (plaintext.trim())
        headings.push({
          path: index.join("."),
          level: level ?? 4,
          text: plaintext.trim(),
          inList,
        });
    } else if (
      PubLeafletBlocksUnorderedList.isMain(block) ||
      PubLeafletBlocksOrderedList.isMain(block)
    )
      visitItems((block as { children?: ListItem[] }).children, index);
  };
  let visitItems = (items: ListItem[] | undefined, index: number[]) =>
    items?.forEach((item, i) => {
      let path = [...index, i];
      visit(item.content, path, true);
      visitItems(item.children, path);
      visitItems(item.orderedListChildren?.children, path);
      visitItems(item.unorderedListChildren?.children, path);
    });
  for (let { block, index } of blocks) visit(block.block, index, false);

  let ids = assignAnchors(headings.map((h) => h.text));
  return headings.map((h, i) => ({ ...h, id: ids[i] }));
}

// Whether a heading's text renders its own links or buttons, which can't sit
// inside another link.
export function hasInteractiveText(
  facets: PubLeafletRichtextFacet.Main[] | undefined,
) {
  if (!Array.isArray(facets)) return false;
  return facets.some((facet) =>
    facet.features.some(
      (f) =>
        PubLeafletRichtextFacet.isLink(f) ||
        PubLeafletRichtextFacet.isDidMention(f) ||
        PubLeafletRichtextFacet.isAtMention(f) ||
        PubLeafletRichtextFacet.isFootnote(f),
    ),
  );
}

// A section's address on the post's own site, wherever it's being read.
export function sectionUrl(
  postUrl: string,
  section: { id: string; pageId?: string },
  origin: string,
) {
  let url = new URL(postUrl, origin);
  url.search = "";
  if (section.pageId) url.searchParams.set("page", section.pageId);
  url.hash = section.id;
  return url.toString();
}
