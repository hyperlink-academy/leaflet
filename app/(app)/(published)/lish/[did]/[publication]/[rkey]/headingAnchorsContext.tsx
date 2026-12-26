"use client";
import { createContext, useContext } from "react";
import type { IndexedBlock } from "src/utils/pageBlocksInOrder";
import { pageHeadings } from "src/utils/headingAnchors";

const HeadingAnchorsContext = createContext<Map<string, string> | null>(null);

// Gives the headings among `blocks` their anchors, which depend on every other
// heading on the page.
export function HeadingAnchorsProvider(props: {
  blocks: IndexedBlock[];
  children: React.ReactNode;
}) {
  let anchors = new Map(pageHeadings(props.blocks).map((h) => [h.path, h.id]));
  return (
    <HeadingAnchorsContext.Provider value={anchors}>
      {props.children}
    </HeadingAnchorsContext.Provider>
  );
}

export function useHeadingAnchor(index: number[]) {
  return useContext(HeadingAnchorsContext)?.get(index.join("."));
}
