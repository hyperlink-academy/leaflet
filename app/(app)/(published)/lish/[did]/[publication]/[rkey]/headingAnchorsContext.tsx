"use client";
import { createContext, useContext } from "react";
import type { IndexedBlock } from "src/utils/pageBlocksInOrder";
import { pageHeadings } from "src/utils/headingAnchors";

const HeadingAnchorsContext = createContext<{
  anchors: Map<string, string>;
  copyLinks: boolean;
} | null>(null);

// Gives the headings among `blocks` their anchors, which depend on every other
// heading on the page.
export function HeadingAnchorsProvider(props: {
  blocks: IndexedBlock[];
  // Whether headings offer their link to copy. Only a post's own pages have an
  // address to give out.
  copyLinks?: boolean;
  children: React.ReactNode;
}) {
  let anchors = new Map(pageHeadings(props.blocks).map((h) => [h.path, h.id]));
  return (
    <HeadingAnchorsContext.Provider
      value={{ anchors, copyLinks: !!props.copyLinks }}
    >
      {props.children}
    </HeadingAnchorsContext.Provider>
  );
}

export function useHeadingAnchor(index: number[]) {
  let context = useContext(HeadingAnchorsContext);
  return {
    id: context?.anchors.get(index.join(".")),
    copyLinks: !!context?.copyLinks,
  };
}
