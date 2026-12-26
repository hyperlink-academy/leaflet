"use client";

import React, { useMemo } from "react";
import { AtUri } from "@atproto/api";
import { getDocumentURL } from "src/utils/getPublicationURL";
import { InteractionPreview } from "components/Interactions/InteractionsPreview";
import { PublicationPostItem } from "./DefaultPublicationHomepage";
import {
  PublicationPostItemSmall,
  PublicationPostItemMedium,
  PublicationPostItemLarge,
} from "./PublicationPostItem";
import { LocalizedDate } from "./LocalizedDate";
import { type NormalizedPublication } from "src/utils/normalizeRecords";
import { getFirstParagraph } from "src/utils/getFirstParagraph";
import { postsListFilterSearch } from "src/utils/postsListPagination";
import {
  getDocumentWiderRelease,
  getGatedPostPolicy,
} from "src/membership";
import { blobRefToSrc, COVER_THUMBNAIL_WIDTH } from "src/utils/blobRefToSrc";
import { useContributorProfiles } from "src/hooks/useContributorProfiles";
import {
  getBylineDids,
  toBylineProfiles,
  formatBylineProfiles,
  namedBylineProfiles,
} from "src/utils/byline";
import { PostByline } from "components/PostByline";
import {
  buildPublicationPosts,
  type PublicationPostsListPost,
} from "src/utils/buildPublicationPosts";

// Re-exported so existing client-side imports keep working; the canonical
// definitions live in the non-client `buildPublicationPosts` module.
export { buildPublicationPosts };
export type { PublicationPostsListPost };

// The author DID for a post is the host of its document AT-URI.
function postOwnerDid(uri: string): string | null {
  try {
    return new AtUri(uri).host;
  } catch {
    return null;
  }
}

export type PublicationPostsListFakePost = {
  title: string;
  description: string;
  date: React.ReactNode;
};

type PublicationForURL = {
  uri: string;
  record: unknown;
};

type PublicationPostsListView = "small" | "medium";

export function PublicationPostsList({
  publication,
  publicationRecord,
  posts,
  fakePosts,
  view = "medium",
  highlightFirstPost = false,
  className,
  inList,
  disableLinks = false,
  pageWidth,
  filterTags,
}: {
  publication: PublicationForURL;
  publicationRecord: NormalizedPublication | null;
  posts?: PublicationPostsListPost[];
  fakePosts?: PublicationPostsListFakePost[];
  view?: PublicationPostsListView;
  highlightFirstPost?: boolean;
  className?: string;
  inList?: boolean;
  disableLinks?: boolean;
  // The width the list is actually being rendered at, which the editor passes
  // from the draft theme — the published record's page width only catches up
  // on publish, so a highlighted post would otherwise lay itself out for a
  // width the editor isn't showing.
  pageWidth?: number;
  filterTags?: string[];
}) {
  const effectivePageWidth = pageWidth ?? publicationRecord?.theme?.pageWidth;
  const unresolvedDids = useMemo(() => {
    const dids = new Set<string>();
    for (const post of posts ?? []) {
      if (post.bylineProfiles) continue;
      const owner = postOwnerDid(post.uri);
      if (!owner) continue;
      for (const did of getBylineDids(post.record, owner)) dids.add(did);
    }
    return Array.from(dids);
  }, [posts]);
  const { data: profilesRecord } = useContributorProfiles(unresolvedDids);
  const authorByUri = useMemo(() => {
    const profiles = new Map(Object.entries(profilesRecord ?? {}));
    const map = new Map<string, React.ReactNode>();
    for (const post of posts ?? []) {
      let byline = post.bylineProfiles;
      if (!byline) {
        const owner = postOwnerDid(post.uri);
        byline = owner
          ? toBylineProfiles(getBylineDids(post.record, owner), profiles)
          : [];
      }
      map.set(
        post.uri,
        disableLinks || namedBylineProfiles(byline).length === 0 ? (
          formatBylineProfiles(byline)
        ) : (
          <PostByline contributors={byline} />
        ),
      );
    }
    return map;
  }, [posts, profilesRecord, disableLinks]);

  return (
    <div
      className={`publicationPostList w-full flex flex-col gap-2 ${className}`}
    >
      {fakePosts
        ? fakePosts.map((post, i) => (
            <PublicationPostItem
              key={i}
              title={post.title}
              description={post.description}
              date={post.date}
            />
          ))
        : posts?.map((post, index) => {
            const doc_record = post.record;
            const quotes = post.mentionsCount;
            const comments =
              publicationRecord?.preferences?.showComments === false
                ? 0
                : post.commentsCount;
            const recommends = post.recommendsCount;
            const tags = doc_record.tags || [];

            const docUrl = getDocumentURL(doc_record, post.uri, publication);
            const postHref = disableLinks
              ? undefined
              : docUrl + postsListFilterSearch(filterTags);
            const date = doc_record.publishedAt ? (
              <LocalizedDate
                dateString={doc_record.publishedAt}
                omitYear
                options={{ year: "2-digit", month: "short", day: "numeric" }}
              />
            ) : undefined;
            const interactions = (
              <InteractionPreview
                postRecord={doc_record}
                quotesCount={quotes}
                commentsCount={comments}
                recommendsCount={recommends}
                documentUri={post.uri}
                tags={tags}
                pubUri={publication.uri}
                publication={publicationRecord || undefined}
                postUrl={docUrl}
                showComments={
                  publicationRecord?.preferences?.showComments !== false
                }
                showMentions={
                  publicationRecord?.preferences?.showMentions !== false
                }
                showRecommends={
                  publicationRecord?.preferences?.showRecommends !== false
                }
              />
            );

            const gatePolicy = post.membersOnly
              ? getGatedPostPolicy(doc_record)
              : null;
            const widerRelease = post.membersOnly
              ? getDocumentWiderRelease(doc_record)
              : null;

            const isHighlightedFirst = highlightFirstPost && index === 0;
            const Variant = isHighlightedFirst
              ? "large"
              : view === "small"
                ? "small"
                : "medium";

            const postDid = new AtUri(post.uri).host;
            // Request a downscaled thumbnail (via Supabase image transform)
            // sized for how the cover image is displayed in each variant,
            // rather than shipping the full-resolution blob.
            const coverImageSrc = doc_record.coverImage
              ? blobRefToSrc(doc_record.coverImage.ref, postDid, undefined, {
                  width:
                    Variant === "large"
                      ? COVER_THUMBNAIL_WIDTH.large
                      : COVER_THUMBNAIL_WIDTH.medium,
                })
              : undefined;

            if (Variant === "large") {
              return (
                <React.Fragment key={post.uri}>
                  <PublicationPostItemLarge
                    inList={inList ?? true}
                    href={postHref}
                    membersOnly={post.membersOnly}
                    publicationUri={publication.uri}
                    gatePolicy={gatePolicy}
                    widerRelease={widerRelease}
                    title={doc_record.title}
                    description={
                      doc_record.description || getFirstParagraph(doc_record)
                    }
                    author={authorByUri.get(post.uri)}
                    date={date}
                    interactions={interactions}
                    coverImageSrc={coverImageSrc}
                    coverImageAlt={doc_record.title}
                    pageWidth={effectivePageWidth}
                  />
                  <hr className="last:hidden border-border-light" />
                </React.Fragment>
              );
            }

            if (Variant === "small") {
              return (
                <React.Fragment key={post.uri}>
                  <PublicationPostItemSmall
                    inList={inList ?? true}
                    href={postHref}
                    membersOnly={post.membersOnly}
                    publicationUri={publication.uri}
                    gatePolicy={gatePolicy}
                    widerRelease={widerRelease}
                    title={doc_record.title}
                    author={authorByUri.get(post.uri)}
                    date={date}
                    interactions={interactions}
                  />
                  <hr className="last:hidden border-border-light" />
                </React.Fragment>
              );
            }

            return (
              <React.Fragment key={post.uri}>
                <PublicationPostItemMedium
                  inList={inList ?? true}
                  href={postHref}
                  membersOnly={post.membersOnly}
                  publicationUri={publication.uri}
                  gatePolicy={gatePolicy}
                    widerRelease={widerRelease}
                  title={doc_record.title}
                  description={
                    doc_record.description || getFirstParagraph(doc_record)
                  }
                  author={authorByUri.get(post.uri)}
                  date={date}
                  interactions={interactions}
                  coverImageSrc={coverImageSrc}
                  coverImageAlt={doc_record.title}
                />
                <hr className="last:hidden border-border-light" />
              </React.Fragment>
            );
          })}
    </div>
  );
}
