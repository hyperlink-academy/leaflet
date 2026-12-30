import {
  PubLeafletBlocksPage,
  PubLeafletPagesCanvas,
  PubLeafletPagesLinearDocument,
} from "lexicons/api";
import { pageHeadings } from "src/utils/headingAnchors";
import { pageBlocksInOrder } from "src/utils/pageBlocksInOrder";
import { pageRecordTextBlocks } from "src/utils/pageRecordTextBlocks";

type Page = PubLeafletPagesLinearDocument.Main | PubLeafletPagesCanvas.Main;

export type OutlineEntry = {
  text: string;
  depth: number;
} & ({ type: "section"; id: string } | { type: "page"; pageId: string });

export type PageOutline = {
  // Undefined for the post's first page, as it is in links to the post.
  pageId?: string;
  title: string;
  // The page this one is linked from. Undefined for the first page.
  parent?: PageOutline;
  entries: OutlineEntry[];
};

// Keyed by page id, with the first page under undefined.
export type PostOutline = Map<string | undefined, PageOutline>;

const MIN_ENTRIES = 3;
const MIN_WORDS = 600;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

// Chinese and Japanese don't put spaces between words, and average about two
// characters to each.
export function countWords(text: string) {
  let cjk = text.match(CJK)?.length ?? 0;
  let words = text.replace(CJK, " ").match(/\S*[\p{L}\p{N}]\S*/gu)?.length ?? 0;
  return words + Math.round(cjk / 2);
}

// Each item's depth under the headings before it. A skipped level (an h4 right
// under an h2) still nests one step, and an item with no level of its own sits
// under the heading it follows.
export function outlineDepths(levels: (number | undefined)[]): number[] {
  let ancestors: number[] = [];
  return levels.map((level) => {
    if (level === undefined) return ancestors.length;
    while (ancestors.length && ancestors[ancestors.length - 1] >= level)
      ancestors.pop();
    ancestors.push(level);
    return ancestors.length - 1;
  });
}

function pageText(page: Page) {
  return pageRecordTextBlocks(page.blocks, {
    isCanvas: PubLeafletPagesCanvas.isMain(page),
    limit: Infinity,
  }).map((block) => block.plaintext.trim());
}

function pageTitle(page: Page) {
  return pageText(page).find(Boolean) ?? "Untitled page";
}

type Item = { level?: number; text: string } & (
  | { type: "section"; id: string }
  | { type: "page"; pageId: string }
);

function pageItems(page: Page, pagesById: Map<string, Page>): Item[] {
  let blocks = pageBlocksInOrder(page);
  // A canvas is panned around rather than scrolled through, so only the pages
  // it links to are listed. Headings inside list items are left out, as they
  // are from the editor's heading sections.
  let headings = new Map(
    PubLeafletPagesCanvas.isMain(page)
      ? []
      : pageHeadings(blocks)
          .filter((h) => !h.inList)
          .map((h) => [h.path, h]),
  );
  let linked = new Set<string>();
  let items: Item[] = [];
  for (let { block, index } of blocks) {
    let heading = headings.get(index.join("."));
    if (heading) {
      let { id, text, level } = heading;
      items.push({ type: "section", id, text, level });
    } else if (PubLeafletBlocksPage.isMain(block.block)) {
      let pageId = block.block.id;
      let target = pagesById.get(pageId);
      if (!target || linked.has(pageId)) continue;
      linked.add(pageId);
      items.push({ type: "page", pageId, text: pageTitle(target) });
    }
  }
  return items;
}

// The contents of a post: an outline for each page that can be reached from
// the first, or null when the post is short enough to do without.
export function postOutline(
  pages: Page[],
  postTitle: string,
): PostOutline | null {
  let [first] = pages;
  if (!first) return null;
  let pagesById = new Map(
    pages.slice(1).flatMap((page) => (page.id ? [[page.id, page]] : [])),
  );
  let outline: PostOutline = new Map();
  let entryCount = 0;
  let words = 0;

  let visit = (page: Page, pageId?: string, parent?: PageOutline) => {
    let items = pageItems(page, pagesById);
    let title = pageId ? pageTitle(page) : postTitle;
    // A subpage that opens with a heading is named by it.
    if (pageId && items[0]?.type === "section" && items[0].text === title)
      items.shift();
    let depths = outlineDepths(items.map((item) => item.level));
    let current: PageOutline = {
      pageId,
      title,
      parent,
      entries: items.map(({ level: _, ...item }, i) => ({
        ...item,
        depth: depths[i],
      })),
    };
    outline.set(pageId, current);
    entryCount += items.length;
    for (let text of pageText(page)) {
      if (words >= MIN_WORDS) break;
      words += countWords(text);
    }
    return current;
  };

  // Breadth first, so a page linked from several places belongs to the
  // shallowest of them.
  let queue = [visit(first)];
  for (let parent of queue)
    for (let entry of parent.entries)
      if (entry.type === "page" && !outline.has(entry.pageId))
        queue.push(visit(pagesById.get(entry.pageId)!, entry.pageId, parent));

  return entryCount >= MIN_ENTRIES && words >= MIN_WORDS ? outline : null;
}
