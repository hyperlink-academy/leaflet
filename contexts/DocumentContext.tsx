"use client";
import { createContext, useContext } from "react";
import type { PostPageData } from "src/utils/getPostPageData";

// Derive types from PostPageData
type NonNullPostPageData = NonNullable<PostPageData>;
export type PublicationContext = NonNullPostPageData["publication"];

export type DocumentContextValue = Pick<
  NonNullPostPageData,
  | "uri"
  | "normalizedDocument"
  | "normalizedPublication"
  | "postUrl"
  | "theme"
  | "prevNext"
  | "quotesAndMentions"
  | "publication"
  | "commentsCount"
  | "commentsCountByPage"
  | "mentions"
  | "recommendsCount"
> &
  // Optional so non-post DocumentProvider consumers (publication pages,
  // previews) don't have to supply them; absent means ungated.
  Partial<Pick<NonNullPostPageData, "membersOnly" | "cta" | "otherPaths">>;

const DocumentContext = createContext<DocumentContextValue | null>(null);

export function useDocument() {
  const ctx = useContext(DocumentContext);
  if (!ctx) throw new Error("useDocument must be used within DocumentProvider");
  return ctx;
}

export function useDocumentOptional() {
  return useContext(DocumentContext);
}

export function DocumentProvider({
  children,
  value,
}: {
  children: React.ReactNode;
  value: DocumentContextValue;
}) {
  return (
    <DocumentContext.Provider value={value}>
      {children}
    </DocumentContext.Provider>
  );
}
