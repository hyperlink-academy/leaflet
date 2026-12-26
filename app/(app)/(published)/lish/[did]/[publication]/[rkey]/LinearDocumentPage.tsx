"use client";
import {
  PubLeafletPagesLinearDocument,
  PubLeafletThemePage,
} from "lexicons/api";
import { PublishedPageThemeProvider } from "components/ThemeManager/PublishedPageThemeProvider";
import { useLeafletContent } from "contexts/LeafletContentContext";
import {
  ExpandedInteractions,
  getQuoteCount,
} from "./Interactions/Interactions";
import { PostContent } from "./PostContent";
import { PostHeader } from "./PostHeader/PostHeader";
import { AppBskyFeedDefs } from "@atproto/api";
import { useInlineDrawer } from "./Interactions/useDrawerOpen";
import { DrawerThreadPageProvider } from "./Interactions/drawerThreadContext";
import { PageWrapper } from "components/Pages/Page";
import { pageHeadings } from "src/utils/headingAnchors";
import { pageScrollerId, useLandOnSection } from "./sectionNavigation";
import { CONTENTS_BUTTON_CLEARANCE, PostContents } from "./PostContents";
import { decodeQuotePosition } from "src/utils/quotePosition";
import { PollData } from "./fetchPollData";
import { SharedPageProps } from "./PostPages";
import { PostPrevNextButtons } from "./PostPrevNextButtons";

import {
  collectFootnotesFromBlocks,
  buildFootnoteIndexMap,
  PublishedFootnoteSection,
} from "./Footnotes/PublishedFootnotes";
import { PublishedFootnoteSideColumn } from "./Footnotes/PublishedFootnoteSideColumn";
import { PublishedFootnotePopover } from "./Footnotes/PublishedFootnotePopover";
import { SubscribePanel } from "components/Subscribe/SubscribeButton";

export function LinearDocumentPage({
  blocks,
  pageTheme,
  ...props
}: Omit<SharedPageProps, "allPages"> & {
  blocks: PubLeafletPagesLinearDocument.Block[];
  pageTheme?: PubLeafletThemePage.Main;
}) {
  const {
    document,
    did,
    profile,
    contributors,
    preferences,
    prerenderedCodeBlocks,
    bskyPostData,
    standardSitePostData,
    standardSitePublicationData,
    pollData,
    document_uri,
    pageId,
    pageOptions,
    fullPageScroll,
    hasPageBackground,
    outline,
  } = props;
  let drawer = useInlineDrawer(document_uri);
  const { pages } = useLeafletContent();
  const footnotes = collectFootnotesFromBlocks(blocks);
  const footnoteIndexMap = buildFootnoteIndexMap(footnotes);
  const headings = pageHeadings(
    blocks.map((block, i) => ({ block, index: [i] })),
  );
  const scrollerId = pageScrollerId(document_uri, pageId);
  useLandOnSection({ scrollerId, pageId, ids: headings.map((h) => h.id) });

  if (!document) return null;

  const isSubpage = !!pageId;
  // A subpage always has the way back up to list.
  const hasContents =
    !!outline && (isSubpage || !!outline.get(undefined)?.entries.length);

  return (
    <PublishedPageThemeProvider theme={pageTheme}>
      <PageWrapper
        pageType="doc"
        fullPageScroll={fullPageScroll}
        id={scrollerId}
        drawerOpen={
          !!drawer && (pageId ? drawer.pageId === pageId : !drawer.pageId)
        }
        pageOptions={
          <>
            {pageOptions}
            {hasContents && <PostContents outline={outline} pageId={pageId} />}
          </>
        }
        footnoteSideColumn={
          !props.hasContentToRight ? (
            <PublishedFootnoteSideColumn
              footnotes={footnotes}
              fullPageScroll={fullPageScroll}
            />
          ) : undefined
        }
      >
        {/* display:contents keeps the article out of layout — PageWrapper's
            content div is itself display:contents, so its children must land
            directly in the scroll container. Not gated on `profile`: a failed
            profile fetch during an ISR render must not bake a title-less page
            into the CDN (PostHeader degrades to record data alone). */}
        <article className="contents">
          {!isSubpage && (
            <PostHeader
              data={document}
              profile={profile}
              contributors={contributors}
              preferences={preferences}
              clearCorner={hasContents}
            />
          )}
          <DrawerThreadPageProvider pageId={pageId}>
            <PostContent
              pollData={pollData}
              pages={pages as PubLeafletPagesLinearDocument.Main[]}
              pageId={pageId}
              copySectionLinks
              className={
                hasContents && isSubpage ? CONTENTS_BUTTON_CLEARANCE : ""
              }
              bskyPostData={bskyPostData}
              standardSitePostData={standardSitePostData}
              standardSitePublicationData={standardSitePublicationData}
              blocks={blocks}
              did={did}
              prerenderedCodeBlocks={prerenderedCodeBlocks}
              footnoteIndexMap={footnoteIndexMap}
            />
          </DrawerThreadPageProvider>
          <PublishedFootnoteSection
            footnotes={footnotes}
            footnoteIndexMap={footnoteIndexMap}
          />
        </article>
        <PostPrevNextButtons
          showPrevNext={preferences.showPrevNext !== false && !isSubpage}
          showFirstLast={preferences.showFirstLast === true && !isSubpage}
          direction={preferences.prevNextDirection}
        />
        <ExpandedInteractions
          pageId={pageId}
          showComments={preferences.showComments !== false}
          showMentions={preferences.showMentions !== false}
          showRecommends={preferences.showRecommends !== false}
          commentsCount={document.commentsCountByPage[pageId ?? ""] ?? 0}
          quotesCount={getQuoteCount(document.quotesAndMentions, pageId) || 0}
          recommendsCount={document.recommendsCount}
        />
        <div className={`spacer h-4 w-full`} />
        {document.publication?.uri && !document.membersOnly?.gated && (
          <div className="px-3 sm:px-4 w-full pt-4">
            <SubscribePanel
              publicationUri={document.publication.uri}
              publicationUrl={props.pubRecord?.url}
              source={{ placement: "post_footer" }}
              publicationName={
                props.pubRecord?.name ?? document.publication.name
              }
              publicationDescription={props.pubRecord?.description}
              newsletterMode={document.publication.newsletterMode}
            />
          </div>
        )}

        {!hasPageBackground && <div className={`spacer h-8 w-full`} />}
      </PageWrapper>
      <PublishedFootnotePopover footnotes={footnotes} />
    </PublishedPageThemeProvider>
  );
}
