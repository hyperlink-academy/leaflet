"use client";
import { useMemo } from "react";
import useSWR from "swr";
import { useDocument } from "contexts/DocumentContext";
import { useClientSearchParams } from "src/hooks/useClientSearchParams";
import { getDocumentURL } from "src/utils/getPublicationURL";
import { prevNextAround } from "src/utils/prevNextPosts";
import {
  postsListFilterFromSearch,
  postsListFilterSearch,
} from "src/utils/postsListPagination";
import { getFilteredPrevNextPosts } from "./getFilteredPrevNextPosts";

// Enough of a post to link to it.
export type PostLink = { uri: string; path?: string | null };
type PostRef = PostLink & { title: string; images?: string[] };

export type ResolvedPrevNext = {
  prev?: PostRef;
  next?: PostRef;
  first?: PostRef;
  last?: PostRef;
  prevPreload?: PostLink;
  nextPreload?: PostLink;
};

export function usePostPrevNext(): {
  prevNext: ResolvedPrevNext | undefined;
  hrefFor: (post: PostLink) => string;
  loading: boolean;
} {
  const { prevNext, publication, uri } = useDocument();
  const params = useClientSearchParams();
  const filterTags = useMemo(() => postsListFilterFromSearch(params), [params]);
  const filtering = !!publication && filterTags.length > 0;

  const { data: filteredRun } = useSWR(
    filtering ? ["filtered-prev-next", publication.uri, ...filterTags] : null,
    () => getFilteredPrevNextPosts(publication!.uri, filterTags),
  );

  return useMemo(() => {
    const href = (search: string) => (post: PostLink) =>
      publication && post.uri
        ? getDocumentURL(
            { site: "", path: post.path ?? undefined },
            post.uri,
            publication,
          ) + search
        : "leaflet.pub/not-found";
    const unfiltered = { prevNext, hrefFor: href(""), loading: false };

    if (!filtering) return unfiltered;
    if (!filteredRun)
      return { prevNext: undefined, hrefFor: href(""), loading: true };
    const around = uri ? prevNextAround(filteredRun, uri) : undefined;
    if (!around) return unfiltered;
    return {
      prevNext: {
        prev: around.prev,
        next: around.next,
        first: around.first,
        last: around.last,
        prevPreload: around.prevPreload,
        nextPreload: around.nextPreload,
      },
      hrefFor: href(postsListFilterSearch(filterTags)),
      loading: false,
    };
  }, [prevNext, publication, uri, filtering, filteredRun, filterTags]);
}
