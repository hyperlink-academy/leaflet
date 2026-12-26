"use client";
import { readSubmissionAudience } from "src/questionsAudience";
import {
  blockSpacingClassName,
  type SpacingKind,
} from "src/utils/blockSpacing";
import {
  PubLeafletBlocksHeader,
  PubLeafletBlocksImage,
  PubLeafletBlocksUnorderedList,
  PubLeafletBlocksOrderedList,
  PubLeafletPagesLinearDocument,
  PubLeafletPagesCanvas,
  PubLeafletBlocksHorizontalRule,
  PubLeafletBlocksBlockquote,
  PubLeafletBlocksButton,
} from "lexicons/api";
import { matchBlock, type BlockHandlers } from "src/utils/blockDispatch";
import { type PublicationPostsListPost } from "../PublicationPostsList";
import { PaginatedPublicationPostsList } from "../PaginatedPublicationPostsList";
import { ChapterShelf } from "../PublicationPostsChapterList";
import type { ChapterCard } from "src/utils/chapterGrouping";
import {
  postsListFilterKey,
  resolvePostsListView,
  resolveReaderControls,
  type PostsListIndexEntry,
} from "src/utils/postsListPagination";
import { getPostsByUris } from "../getPostsByUris";
import type { NormalizedPublication } from "src/utils/normalizeRecords";

import {
  blobRefCid,
  blobRefToSrc,
  POST_BODY_IMAGE_WIDTH,
} from "src/utils/blobRefToSrc";
import { snapToImageWidth } from "supabase/imageSizes";
import { srcDocSandbox } from "src/utils/srcDocSandbox";
import { TextBlock } from "./Blocks/TextBlock";
import { StaticMathBlock } from "./Blocks/StaticMathBlock";
import { InkSvg } from "components/Blocks/DrawingBlock/InkSvg";
import { PubCodeBlock } from "./Blocks/PubCodeBlock";
import { AppBskyFeedDefs } from "@atproto/api";
import { PubBlueskyPostBlock } from "./Blocks/PublishBskyPostBlock";
import { StandardSitePostItemView } from "components/Blocks/StandardSitePostBlock/StandardSitePostItem";
import type { StandardSitePostData } from "app/api/rpc/[command]/get_standard_site_posts";
import {
  StandardSitePublicationItem,
  StandardSitePublicationItemView,
} from "components/Blocks/StandardSitePublicationBlock/StandardSitePublicationItem";
import type { StandardSitePublicationData } from "app/api/rpc/[command]/get_standard_site_publications";
import {
  WithPublicationTheme,
  PublicationThemeWrapper,
} from "components/ThemeManager/PublicationThemeProvider";
import { useStandardSitePublication } from "components/StandardSitePublicationDataProvider";
import { PublishedPageLinkBlock } from "./Blocks/PublishedPageBlock";
import { CanvasBlocks } from "./CanvasBlockContent";
import { PublishedPageThemeProvider } from "components/ThemeManager/PublishedPageThemeProvider";
import { ScaledCanvas } from "components/Blocks/ScaledCanvas";
import { ReadOnlyAltText } from "components/Blocks/ReadOnlyAltText";
import { PublishedImageGallery } from "./Blocks/PublishedImageGallery";
import { PublishedImageBlock } from "./Blocks/PublishedImageBlock";
import { useOpenImageLightbox } from "./GlobalImageLightbox";
import { PublishedPollBlock } from "./Blocks/PublishedPollBlock";
import { PollData } from "./fetchPollData";
import { ButtonPrimary } from "components/Buttons";
import { SubscribePanel } from "components/Subscribe/SubscribeButton";
import { blockTextSize } from "src/utils/blockTextSize";
import { hasInteractiveText } from "src/utils/headingAnchors";
import { PostNotAvailable } from "components/Blocks/BlueskyPostBlock/BlueskyEmbed";
import { useIframeChannel } from "src/hooks/useIframeChannel";
import { usePubTheme } from "components/ThemeManager/PublicationThemeProvider";
import { useDocument, useDocumentOptional } from "contexts/DocumentContext";
import { usePostFrame } from "./postFrame";
import { CheckboxChecked } from "components/Icons/CheckboxChecked";
import { CheckboxEmpty } from "components/Icons/CheckboxEmpty";
import { MembersOnlyPaywall } from "./MembersOnlyPaywall";
import { PublishedRecommendedPubs } from "./Blocks/PublishedRecommendedPubs";
import { DocumentReplies } from "components/Blocks/ReplyBlock/DocumentReplies";
import { DEFAULT_REPLY_PROMPT_TEXT } from "components/Blocks/ReplyBlock/constants";
import { DocumentQuestions } from "components/Blocks/QuestionsBlock/DocumentQuestions";
import { InteractionBlockFrame } from "components/Blocks/InteractionBlockFrame";
import { interactionBlockAnchor } from "src/utils/interactionBlockAnchor";
import { useOptionalPostResources } from "./PostDataProvider";
import { PostHeader } from "./PostHeader/PostHeader";
import { usePostHeaderBlockData } from "./PostHeader/postHeaderBlockContext";
import { PublishedTable } from "./Blocks/PublishedTable";
import {
  HeadingAnchorsProvider,
  useHeadingAnchor,
} from "./headingAnchorsContext";
import { HeadingLink } from "./HeadingLink";
import { CopyableSection } from "./CopyableSection";

// Mirrors HeadingStyle in components/Blocks/TextBlock/index.tsx so published
// headers match the editor exactly. Keep the two in sync — see the
// mirror-editor-block-styles skill.
const HeadingStyle: { [level: number]: string } = {
  1: "font-bold leading-tight pb-1 [font-family:var(--theme-heading-font)]",
  2: "font-bold leading-tight pb-1 [font-family:var(--theme-heading-font)]",
  3: "font-bold leading-tight pb-1 [font-family:var(--theme-heading-font)]",
  4: "font-bold leading-snug pb-1 text-secondary [font-family:var(--theme-heading-font)]",
};

export type PostsListData = {
  publication: { uri: string; record: unknown };
  publicationRecord: NormalizedPublication | null;
  // Per tag-filter signature (postsListFilterKey), what the blocks using that
  // filter need: list views the full ordered post list (`uris`, or `index`
  // when a block has reader controls) plus an SSR-seeded, byline-resolved
  // first batch; chapter views the server-grouped cards and the newest post
  // for the "Latest" highlight.
  initialByFilter: Record<
    string,
    {
      uris?: string[];
      initialPosts: PublicationPostsListPost[];
      index?: PostsListIndexEntry[];
      latestPost?: PublicationPostsListPost;
      chapters?: ChapterCard[];
    }
  >;
};

export function PostContent({
  blocks,
  did,
  preview,
  className,
  prerenderedCodeBlocks,
  bskyPostData,
  standardSitePostData,
  pageId,
  pages,
  pollData,
  footnoteIndexMap,
  postsListData,
  standardSitePublicationData,
  copySectionLinks,
}: {
  copySectionLinks?: boolean;
  blocks: PubLeafletPagesLinearDocument.Block[];
  pageId?: string;
  did: string;
  preview?: boolean;
  className?: string;
  prerenderedCodeBlocks?: Map<string, string>;
  bskyPostData: AppBskyFeedDefs.PostView[];
  standardSitePostData: StandardSitePostData[];
  // Server-fetched like standardSitePostData so the block is in the SSR HTML;
  // callers that don't thread it fall back to the client SWR fetch.
  standardSitePublicationData?: StandardSitePublicationData[];
  pollData: PollData[];
  pages: (PubLeafletPagesLinearDocument.Main | PubLeafletPagesCanvas.Main)[];
  footnoteIndexMap?: Map<string, number>;
  postsListData?: PostsListData;
}) {
  return (
    <HeadingAnchorsProvider
      blocks={blocks.map((block, i) => ({ block, index: [i] }))}
      copyLinks={copySectionLinks}
    >
      <div
        //The postContent class is important for QuoteHandler
        // See components/Blocks/index.tsx — flex over a long block list makes any
        // change inside one block re-run the flex algorithm over all of them.
        className={`postContent flow-root sm:px-4 px-3 sm:pt-3 pt-2 pb-0 ${className}`}
      >
        {blocks.map((b, index) => {
          return (
            <Block
              pageId={pageId}
              pages={pages}
              bskyPostData={bskyPostData}
              standardSitePostData={standardSitePostData}
              standardSitePublicationData={standardSitePublicationData}
              block={b}
              did={did}
              key={index}
              previousBlock={blocks[index - 1]}
              nextBlock={blocks[index + 1]}
              index={[index]}
              preview={preview}
              prerenderedCodeBlocks={prerenderedCodeBlocks}
              pollData={pollData}
              footnoteIndexMap={footnoteIndexMap}
              postsListData={postsListData}
              isFirst={index === 0}
              isLast={index === blocks.length - 1}
            />
          );
        })}
      </div>
    </HeadingAnchorsProvider>
  );
}

export let Block = ({
  block,
  did,
  isList,
  index,
  preview,
  previousBlock,
  nextBlock,
  prerenderedCodeBlocks,
  bskyPostData,
  standardSitePostData,
  standardSitePublicationData,
  pageId,
  pages,
  pollData,
  footnoteIndexMap,
  postsListData,
  isFirst,
  isLast,
  canvasWidth,
}: {
  pageId?: string;
  /** Canvas px the block is laid out at; requests images sized for it. */
  canvasWidth?: number;
  preview?: boolean;
  index: number[];
  block: PubLeafletPagesLinearDocument.Block;
  did: string;
  isList?: boolean;
  pages: (PubLeafletPagesLinearDocument.Main | PubLeafletPagesCanvas.Main)[];
  previousBlock?: PubLeafletPagesLinearDocument.Block;
  nextBlock?: PubLeafletPagesLinearDocument.Block;
  prerenderedCodeBlocks?: Map<string, string>;
  bskyPostData: AppBskyFeedDefs.PostView[];
  standardSitePostData: StandardSitePostData[];
  standardSitePublicationData?: StandardSitePublicationData[];
  pollData: PollData[];
  footnoteIndexMap?: Map<string, number>;
  postsListData?: PostsListData;
  isFirst?: boolean;
  isLast?: boolean;
}) => {
  let b = block;
  let { id: headingAnchor, copyLinks } = useHeadingAnchor(index);
  let openLightbox = useOpenImageLightbox();
  let canOpenLightbox = !!openLightbox && !preview;
  let document = useDocumentOptional();
  let postHeaderData = usePostHeaderBlockData();
  let postResources = useOptionalPostResources();
  let replyData = postResources?.replyData;
  let questionData = postResources?.questionData;
  let tierNames = postResources?.tierNames;
  let interactionPublication = document?.publication
    ? {
        publicationUri: document.publication.uri,
        publicationUrl: document.normalizedPublication?.url,
        publicationName:
          document.normalizedPublication?.name ?? document.publication.name,
        publicationDescription: document.normalizedPublication?.description,
        newsletterMode: document.publication.newsletterMode,
      }
    : undefined;
  let blockTierNames = (tierIds: string[]) =>
    tierIds.flatMap((id) => (tierNames?.[id] ? [tierNames[id]] : []));
  let currentPublicationUri = document?.publication?.uri ?? null;
  let blockProps = {
    style: {
      scrollMarginTop: "4rem",
      scrollMarginBottom: "4rem",
      wordBreak: "break-word" as React.CSSProperties["wordBreak"],
    },
    id: preview
      ? undefined
      : pageId
        ? `${pageId}~${index.join(".")}`
        : index.join("."),
    "data-index": index.join("."),
    "data-page-id": pageId,
  };
  let alignment =
    b.alignment === "lex:pub.leaflet.pages.linearDocument#textAlignRight"
      ? "text-right justify-end"
      : b.alignment === "lex:pub.leaflet.pages.linearDocument#textAlignCenter"
        ? "text-center justify-center"
        : b.alignment ===
            "lex:pub.leaflet.pages.linearDocument#textAlignJustify"
          ? "text-justify justify-start"
          : b.alignment === "lex:pub.leaflet.pages.linearDocument#textAlignLeft"
            ? "text-left justify-start"
            : undefined;
  if (
    !alignment &&
    (PubLeafletBlocksImage.isMain(b.block) ||
      PubLeafletBlocksButton.isMain(b.block))
  )
    alignment = "text-center justify-center";

  let previousKind = previousBlock && spacingKind(previousBlock.block);
  let className = `
    postBlockWrapper
    ${blockSpacingClassName({
      kind: spacingKind(b.block),
      headingLevel: PubLeafletBlocksHeader.isMain(b.block)
        ? b.block.level
        : undefined,
      previous: previousKind,
      isFirst: !!isFirst,
      isLast: !!isLast,
      isListItem: isList,
    })}
    ${isList && "isListItem"}
    ${alignment}
    `;

  // A list item's top margin sits inside its flex row, so unlike a paragraph's
  // it can't collapse into the previous block's bottom margin; pull the list up
  // by that margin so it spaces like the editor's list rows.
  let listPullUp =
    previousKind && previousKind !== "heading" && previousKind !== "list"
      ? "-mt-1"
      : "";

  const handlers: BlockHandlers<React.ReactNode> = {
    "pub.leaflet.blocks.page": (block) => {
      let id = block.id;
      let page = pages.find((p) => p.id === id);
      if (!page) return;

      const isCanvas = PubLeafletPagesCanvas.isMain(page);

      return (
        <PublishedPageLinkBlock
          blocks={page.blocks}
          theme={page.theme}
          canvasBackground={isCanvas ? page.background : undefined}
          canvasPattern={isCanvas ? page.pattern : undefined}
          pageId={id}
          parentPageId={pageId}
          did={did}
          bskyPostData={bskyPostData}
          standardSitePostData={standardSitePostData}
          isCanvas={isCanvas}
          pages={pages}
          className={className}
          display={block.display}
        />
      );
    },
    "pub.leaflet.blocks.embeddedCanvas": (block) => {
      let page = pages.find((p) => p.id === block.id);
      if (!PubLeafletPagesCanvas.isMain(page) || !page.width || !page.height)
        return;
      let size = { width: page.width, height: page.height };
      return (
        <PublishedPageThemeProvider theme={page.theme} key={block.id}>
          <div className={`relative ${className}`} {...blockProps}>
            <div className="w-full block-border overflow-clip bg-bg-page">
              <ScaledCanvas size={size} alt={block.alt}>
                <CanvasBlocks
                  blocks={page.blocks}
                  background={page.background}
                  pattern={page.pattern}
                  size={size}
                  did={did}
                  bskyPostData={bskyPostData}
                  standardSitePostData={standardSitePostData}
                  pollData={pollData}
                  pages={pages}
                  preview
                />
              </ScaledCanvas>
            </div>
            {block.alt && <ReadOnlyAltText alt={block.alt} />}
          </div>
        </PublishedPageThemeProvider>
      );
    },
    "pub.leaflet.blocks.bskyPost": (block) => {
      let uri = block.postRef.uri;
      let post = bskyPostData.find((p) => p.uri === uri);
      if (!post) return <PostNotAvailable />;
      return (
        <PubBlueskyPostBlock
          post={post}
          className={className}
          pageId={pageId}
          clientHost={block.clientHost}
          view={block.view}
        />
      );
    },
    "pub.leaflet.blocks.standardSitePost": (block) => {
      let uri = block.uri;
      let post = standardSitePostData.find((p) => p.uri === uri);
      if (!post) {
        return (
          <div className={className} {...blockProps}>
            <p className="text-sm italic text-tertiary">Post not found.</p>
          </div>
        );
      }
      // default to "medium" to match the draft (StandardSitePostBlock),
      // since the publish step omits size when it hasn't been explicitly set
      let size: "large" | "medium" | "small" =
        block.size === "large"
          ? "large"
          : block.size === "small"
            ? "small"
            : "medium";
      return (
        <div className={className} {...blockProps}>
          <div className="standardSitePostBlock block-border overflow-hidden w-full">
            <PublicationThemeWrapper
              postRecord={post.record}
              pubRecord={post.publication?.record ?? undefined}
              enabled={block.showPublicationTheme !== false}
            >
              <div className="bg-bg-page">
                <StandardSitePostItemView
                  post={post}
                  size={size}
                  currentPublicationUri={currentPublicationUri}
                />
              </div>
            </PublicationThemeWrapper>
          </div>
        </div>
      );
    },
    "pub.leaflet.blocks.standardSitePublication": (block) => {
      return (
        <div className={className} {...blockProps}>
          <PublishedStandardSitePublicationBlock
            uri={block.uri}
            showPublicationTheme={block.showPublicationTheme !== false}
            initialData={standardSitePublicationData?.find(
              (p) => p.uri === block.uri,
            )}
          />
        </div>
      );
    },
    "pub.leaflet.blocks.iframe": (block) => {
      return (
        <PublishedIframeBlock
          url={block.url}
          html={block.html}
          height={block.height}
          aspectRatio={block.aspectRatio}
          pageId={pageId}
        />
      );
    },
    "pub.leaflet.blocks.html": (block) => {
      return (
        <PublishedIframeBlock
          html={block.html}
          height={block.height}
          aspectRatio={block.aspectRatio}
          pageId={pageId}
        />
      );
    },
    "pub.leaflet.blocks.horizontalRule": () => {
      return <hr className="my-4 w-full border-border-light" />;
    },
    "pub.leaflet.blocks.membersOnlyDelimiter": () => {
      // Full-access viewers read straight through; for everyone else the
      // delimiter is the last served block and renders the paywall.
      if (!document?.membersOnly?.gated) return null;
      return (
        <div className={className}>
          <MembersOnlyPaywall />
        </div>
      );
    },
    "pub.leaflet.blocks.signup": () => {
      if (!document?.publication?.uri) return null;
      return (
        <div className={className} {...blockProps}>
          <SubscribePanel
            publicationUri={document.publication.uri}
            publicationUrl={document.normalizedPublication?.url}
            source={{ placement: "signup_block" }}
            publicationName={
              document.normalizedPublication?.name ?? document.publication.name
            }
            publicationDescription={document.normalizedPublication?.description}
            newsletterMode={document.publication.newsletterMode}
          />
        </div>
      );
    },
    "pub.leaflet.blocks.postHeader": (block) => {
      if (!postHeaderData) return null;
      return (
        <div className="postHeaderBlock w-full bg-bg-page block-border p-0!">
          <PostHeader
            data={postHeaderData.data}
            profile={postHeaderData.profile}
            contributors={postHeaderData.contributors}
            preferences={postHeaderData.preferences}
            compact={block.compact}
          />
        </div>
      );
    },
    "pub.leaflet.blocks.recommendedPubs": (block) => {
      if (!currentPublicationUri) return null;
      return (
        <div className={className} {...blockProps}>
          <PublishedRecommendedPubs
            publicationUri={currentPublicationUri}
            compact={block.compact}
          />
        </div>
      );
    },
    "pub.leaflet.blocks.reply": (block) => {
      if (!document || preview) return null;
      let submission = readSubmissionAudience(block.audience);
      return (
        <div className={className} {...blockProps}>
          <InteractionBlockFrame
            anchor={interactionBlockAnchor("replies", block.key)}
            className="replyBlock light-container rounded-lg! block-border w-full p-2 sm:p-3 overflow-hidden"
          >
            {() => (
              <DocumentReplies
                documentUri={document.uri}
                block={block.key ?? null}
                initialReplies={replyData}
                buttonText={block.buttonText}
                prompt={block.promptText || DEFAULT_REPLY_PROMPT_TEXT}
                showThemes={block.showPublicationTheme !== false}
                audience={submission.audience}
                tierIds={submission.tierIds}
                tierNames={blockTierNames(submission.tierIds)}
                closesAt={block.closesAt}
                publication={interactionPublication}
              />
            )}
          </InteractionBlockFrame>
        </div>
      );
    },
    "pub.leaflet.blocks.questions": (block) => {
      if (!document || preview) return null;
      let submission = readSubmissionAudience(block.audience);
      return (
        <div className={className} {...blockProps}>
          <InteractionBlockFrame
            anchor={interactionBlockAnchor("questions", block.key)}
            className="questionsBlock light-container rounded-lg! block-border w-full p-2 sm:p-3"
          >
            {(targeted) => (
              <DocumentQuestions
                documentUri={document.uri}
                block={block.key ?? null}
                initialQuestions={questionData}
                buttonText={block.buttonText}
                audience={submission.audience}
                tierIds={submission.tierIds}
                tierNames={blockTierNames(submission.tierIds)}
                closesAt={block.closesAt}
                showPending={!!block.showPending}
                publication={interactionPublication}
                autoFocus={targeted}
              />
            )}
          </InteractionBlockFrame>
        </div>
      );
    },
    "pub.leaflet.blocks.postsList": (block) => {
      if (!postsListData) return null;
      const view = resolvePostsListView(block.view);
      const key = postsListFilterKey(block.filterByTags);
      const seed = postsListData.initialByFilter[key];
      if (!seed) return null;
      if (view === "chapter") {
        return (
          <div className={className} {...blockProps}>
            <ChapterShelf
              publication={postsListData.publication}
              publicationRecord={postsListData.publicationRecord}
              cards={seed.chapters ?? []}
              latestPost={seed.latestPost}
              highlightLatest={!!block.highlightFirstPost}
              showPageCount={block.showPageCount ?? true}
              filterTags={block.filterByTags}
            />
          </div>
        );
      }
      return (
        <div className={className} {...blockProps}>
          <PaginatedPublicationPostsList
            publication={postsListData.publication}
            publicationRecord={postsListData.publicationRecord}
            uris={seed.uris}
            index={seed.index}
            knownPosts={seed.initialPosts}
            loadBatch={getPostsByUris}
            view={view}
            highlightFirstPost={!!block.highlightFirstPost}
            limit={block.limit}
            readerControls={resolveReaderControls(block)}
            filterTags={block.filterByTags}
          />
        </div>
      );
    },
    "pub.leaflet.blocks.poll": (block) => {
      let { cid, uri } = block.pollRef;
      const pollVoteData = pollData.find((p) => p.uri === uri && p.cid === cid);
      if (!pollVoteData) return null;
      return (
        <PublishedPollBlock
          block={block}
          className={className}
          pollData={pollVoteData}
        />
      );
    },
    "pub.leaflet.blocks.button": (block) => {
      let fullWidth =
        b.alignment === "lex:pub.leaflet.pages.linearDocument#textAlignJustify";
      return (
        <div className={`flex ${alignment} ${className}`} {...blockProps}>
          <a
            href={block.url}
            target="_blank"
            rel="noopener noreferrer"
            className={fullWidth ? "w-full" : undefined}
          >
            <ButtonPrimary role="link" type="submit" fullWidth={fullWidth}>
              {block.text}
            </ButtonPrimary>
          </a>
        </div>
      );
    },
    "pub.leaflet.blocks.unorderedList": (block) => {
      return (
        <ul className={`pb-2 ${listPullUp}`}>
          {block.children.map((child, i) => (
            <ListItem
              pollData={pollData}
              pages={pages}
              bskyPostData={bskyPostData}
              standardSitePostData={standardSitePostData}
              standardSitePublicationData={standardSitePublicationData}
              index={[...index, i]}
              item={child}
              did={did}
              key={i}
              className={className}
              pageId={pageId}
              footnoteIndexMap={footnoteIndexMap}
            />
          ))}
        </ul>
      );
    },
    "pub.leaflet.blocks.orderedList": (block) => {
      return (
        <ol className={`pb-2 ${listPullUp}`} start={block.startIndex || 1}>
          {block.children.map((child, i) => (
            <OrderedListItem
              pollData={pollData}
              pages={pages}
              bskyPostData={bskyPostData}
              standardSitePostData={standardSitePostData}
              standardSitePublicationData={standardSitePublicationData}
              index={[...index, i]}
              item={child}
              did={did}
              key={i}
              className={className}
              pageId={pageId}
              startIndex={block.startIndex || 1}
              footnoteIndexMap={footnoteIndexMap}
            />
          ))}
        </ol>
      );
    },
    "pub.leaflet.blocks.drawing": (block) => (
      <div className="w-full">
        <InkSvg
          viewBox={block.viewBox}
          strokes={block.strokes.map((stroke, i) => ({
            id: String(i),
            stroke,
          }))}
          fills={block.fills?.map((fill, i) => ({ id: String(i), fill }))}
        />
      </div>
    ),
    "pub.leaflet.blocks.math": (block) => {
      return <StaticMathBlock block={block} />;
    },
    "pub.leaflet.blocks.code": (block) => {
      let pageKey = pageId && pageId !== pages[0]?.id ? pageId : "";
      let html = prerenderedCodeBlocks?.get(`${pageKey}:${index.join(".")}`);
      return <PubCodeBlock block={block} prerenderedCode={html} />;
    },
    "pub.leaflet.blocks.website": (block) => {
      return (
        <a
          {...blockProps}
          href={block.src}
          target="_blank"
          className={`
          ${className}
          externalLinkBlock flex relative group/linkBlock
          h-[104px] w-full bg-bg-page overflow-hidden text-primary hover:no-underline no-underline
          hover:border-accent-contrast  shadow-sm
          block-border
          `}
        >
          <div className="pt-2 pb-2 px-3 grow min-w-0">
            <div className="flex flex-col w-full min-w-0 h-full grow ">
              <div
                className={`linkBlockTitle bg-transparent -mb-0.5  border-none font-bold outline-hidden resize-none align-top border h-[24px] line-clamp-1`}
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  wordBreak: "break-all",
                }}
              >
                {block.title}
              </div>

              <div
                className={`linkBlockDescription text-sm bg-transparent border-none outline-hidden resize-none align-top  grow line-clamp-2`}
              >
                {block.description}
              </div>
              <div
                style={{ wordBreak: "break-word" }} // better than tailwind break-all!
                className={`min-w-0 w-full line-clamp-1 text-xs italic group-hover/linkBlock:text-accent-contrast text-tertiary`}
              >
                {block.src}
              </div>
            </div>
          </div>
          {block.previewImage && (
            <div
              className={`imagePreview w-[120px] m-2 -mb-2 bg-cover shrink-0 rounded-t-md border border-border rotate-[4deg] origin-center relative`}
              style={{
                backgroundImage: `url(${blobRefToSrc(block.previewImage?.ref, did, undefined, { width: 360 })})`,
                backgroundPosition: "center",
              }}
            />
          )}
        </a>
      );
    },
    "pub.leaflet.blocks.image": (block) => {
      // A canvas block has a fixed width and the zoom layer is rasterized at
      // 1 canvas px per CSS px, so a body-column-sized image only costs
      // decode time (the first zoom-out decodes every image on the page).
      let src = blobRefToSrc(block.image.ref, did, undefined, {
        width: canvasWidth
          ? snapToImageWidth(Math.ceil(canvasWidth * 2))
          : POST_BODY_IMAGE_WIDTH,
      });
      let cid = blobRefCid(block.image.ref);
      let videoSrc =
        block.image.mimeType === "image/gif"
          ? blobRefToSrc(block.image.ref, did, undefined, { format: "mp4" })
          : undefined;
      let isFullBleed = block.fullBleed;
      let prevIsFullBleed =
        previousBlock?.block &&
        PubLeafletBlocksImage.isMain(previousBlock.block) &&
        previousBlock.block.fullBleed;
      let nextIsFullBleed =
        nextBlock?.block &&
        PubLeafletBlocksImage.isMain(nextBlock.block) &&
        nextBlock.block.fullBleed;

      let fullBleedClassName = isFullBleed
        ? `
          -mx-3 sm:-mx-4 rounded-[0px]! sm:w-[calc(100%+32px)] w-[calc(100%+24px)]
          ${isFirst ? "-mt-2 sm:-mt-3" : prevIsFullBleed ? "-mt-[5px]" : ""}
          ${isLast ? "-mb-1 sm:-mb-4" : nextIsFullBleed ? "-mb-[9px]" : ""}
        `
        : "";

      return (
        <div
          className={`imageBlock flex ${isFullBleed ? "" : alignment} ${fullBleedClassName}`}
          {...blockProps}
        >
          <PublishedImageBlock
            src={src}
            alt={block.alt}
            height={block.aspectRatio?.height}
            width={block.aspectRatio?.width}
            displayWidth={block.width}
            mimeType={block.image.mimeType}
            videoSrc={videoSrc}
            isFullBleed={isFullBleed}
            className={className}
            // The first block of a page is the one image plausibly above the
            // fold; everything below defers.
            loading={isFirst ? undefined : "lazy"}
            onOpenLightbox={
              canOpenLightbox ? () => openLightbox?.(pageId, cid) : undefined
            }
            onOpenAltInLightbox={
              canOpenLightbox
                ? () => openLightbox?.(pageId, cid, { altExpanded: true })
                : undefined
            }
          />
        </div>
      );
    },
    "pub.leaflet.blocks.imageGallery": (block) => {
      return (
        <div className={className} {...blockProps}>
          <PublishedImageGallery block={block} did={did} />
        </div>
      );
    },
    "pub.leaflet.blocks.blockquote": (block) => {
      return (
        // all this margin stuff is a highly unfortunate hack so that the border-l on blockquote is the height of just the text rather than the height of the block, which includes padding.
        <blockquote
          className={`blockquote whitespace-pre-wrap py-0! ${className} ${PubLeafletBlocksBlockquote.isMain(previousBlock?.block) && !isList ? "pt-3!" : ""}`}
          {...blockProps}
        >
          <TextBlock
            facets={block.facets}
            plaintext={block.plaintext}
            index={index}
            preview={preview}
            pageId={pageId}
            footnoteIndexMap={footnoteIndexMap}
          />
        </blockquote>
      );
    },
    "pub.leaflet.blocks.text": (block) => {
      return (
        <p
          className={`textBlock whitespace-pre-wrap ${className} ${block.textSize === "small" ? "text-secondary" : "text-primary"}`}
          {...blockProps}
          // em-based so small/large scale with the theme's custom base font
          // size, matching the editor's .textSizeSmall/.textSizeLarge classes.
          // An inline font-size is required here because it would otherwise be
          // clobbered by the base blockTextSize.p size.
          style={{
            ...blockProps.style,
            fontSize:
              block.textSize === "small"
                ? "0.875em"
                : block.textSize === "large"
                  ? "1.125em"
                  : blockTextSize.p,
          }}
        >
          <TextBlock
            facets={block.facets}
            plaintext={block.plaintext}
            index={index}
            preview={preview}
            pageId={pageId}
            footnoteIndexMap={footnoteIndexMap}
          />
        </p>
      );
    },
    "pub.leaflet.blocks.table": (block) => (
      <div className={className} {...blockProps}>
        <PublishedTable
          block={block}
          index={index}
          pageId={pageId}
          preview={preview}
          footnoteIndexMap={footnoteIndexMap}
        />
      </div>
    ),
    "pub.leaflet.blocks.header": (block) => {
      let headingProps = {
        ...blockProps,
        id: preview ? undefined : headingAnchor ?? blockProps.id,
      };
      let textBlockProps = {
        ...block,
        index,
        preview,
        pageId,
        footnoteIndexMap,
      };
      let link = (children: React.ReactNode) =>
        preview || !headingAnchor || hasInteractiveText(block.facets) ? (
          children
        ) : (
          <HeadingLink id={headingAnchor} pageId={pageId}>
            {children}
          </HeadingLink>
        );
      let withCopyLink = (heading: React.ReactNode, fontSize: string) =>
        !copyLinks || preview || !headingAnchor || isList ? (
          heading
        ) : (
          <CopyableSection
            id={headingAnchor}
            pageId={pageId}
            title={block.plaintext}
            fontSize={fontSize}
          >
            {heading}
          </CopyableSection>
        );
      // Tags sit one level below the block's nominal level: the page's h1 is
      // outside the body (PostHeader's title on posts, the publication name on
      // publication pages), so body headings start at h2. Sizes stay on the
      // nominal scale via the inline blockTextSize font-size, and the
      // hNBlock class names keep matching the block level.
      if (block.level === 1)
        return withCopyLink(
          <h2
            className={`h1Block whitespace-pre-wrap ${className} ${HeadingStyle[1]}`}
            {...headingProps}
            style={{ ...headingProps.style, fontSize: blockTextSize.h1 }}
          >
            {link(<TextBlock {...textBlockProps} />)}
          </h2>,
          blockTextSize.h1,
        );
      if (block.level === 2)
        return withCopyLink(
          <h3
            className={`h2Block whitespace-pre-wrap ${className} ${HeadingStyle[2]}`}
            {...headingProps}
            style={{ ...headingProps.style, fontSize: blockTextSize.h2 }}
          >
            {link(<TextBlock {...textBlockProps} />)}
          </h3>,
          blockTextSize.h2,
        );
      if (block.level === 3)
        return withCopyLink(
          <h4
            className={`h3Block whitespace-pre-wrap ${className} ${HeadingStyle[3]}`}
            {...headingProps}
            style={{ ...headingProps.style, fontSize: blockTextSize.h3 }}
          >
            {link(<TextBlock {...textBlockProps} />)}
          </h4>,
          blockTextSize.h3,
        );
      return withCopyLink(
        <h5
          className={`h6Block whitespace-pre-wrap ${className} ${HeadingStyle[4]}`}
          {...headingProps}
          style={{ ...headingProps.style, fontSize: blockTextSize.h4 }}
        >
          {link(<TextBlock {...textBlockProps} />)}
        </h5>,
        blockTextSize.h4,
      );
    },
  };

  return matchBlock(b.block, handlers, () => null);
};

function PublishedStandardSitePublicationBlock(props: {
  uri: string;
  showPublicationTheme: boolean;
  initialData?: StandardSitePublicationData;
}) {
  let { data: fetched } = useStandardSitePublication(
    props.initialData ? null : props.uri,
  );
  let publication = props.initialData ?? fetched;

  return (
    <div className="standardSitePublicationBlock block-border overflow-hidden w-full">
      <WithPublicationTheme
        record={publication?.record}
        uri={publication?.uri}
        enabled={props.showPublicationTheme}
      >
        <div className="bg-bg-page">
          {props.initialData ? (
            <StandardSitePublicationItemView publication={props.initialData} />
          ) : (
            <StandardSitePublicationItem uri={props.uri} />
          )}
        </div>
      </WithPublicationTheme>
    </div>
  );
}

function PublishedIframeBlock(props: {
  url?: string;
  html?: string;
  height?: number;
  aspectRatio?: { width: number; height: number };
  pageId?: string;
}) {
  let parentPage = props.pageId
    ? { type: "doc" as const, id: props.pageId }
    : undefined;
  let frame = usePostFrame();
  let { iframeRef } = useIframeChannel({
    onOpen: (url) => {
      frame.openPage(parentPage, { type: "iframe", url });
    },
    onReplaceWith: () => {},
    onAddBelow: () => {},
  });

  let { theme } = useDocument();
  let pubTheme = usePubTheme({ theme });

  let aspectRatioValue = props.aspectRatio
    ? `${props.aspectRatio.width}/${props.aspectRatio.height}`
    : undefined;

  if (props.html) {
    return (
      <iframe
        className={`relative w-full overflow-hidden group/embedBlock block-border my-2 ${aspectRatioValue ? "h-auto" : ""}`}
        style={
          aspectRatioValue
            ? { aspectRatio: aspectRatioValue }
            : { height: props.height }
        }
        srcDoc={props.html}
        sandbox={srcDocSandbox}
        allow="fullscreen"
        loading="lazy"
        referrerPolicy="no-referrer"
      />
    );
  }
  if (!props.url) return null;
  let iframeSrc = new URL(props.url);
  iframeSrc.searchParams.set("parts.page.embed.ctx.mode", "view");
  iframeSrc.searchParams.set(
    "parts.page.embed.ctx.bgColor",
    pubTheme.bgPage.toString("hex"),
  );
  iframeSrc.searchParams.set(
    "parts.page.embed.ctx.primaryColor",
    pubTheme.primary.toString("hex"),
  );

  return (
    <iframe
      ref={iframeRef}
      className={`relative w-full overflow-hidden group/embedBlock block-border my-2 ${aspectRatioValue ? "h-auto" : ""}`}
      style={
        aspectRatioValue
          ? { aspectRatio: aspectRatioValue }
          : { height: props.height }
      }
      src={iframeSrc.toString()}
      allow="fullscreen"
      loading="lazy"
    />
  );
}

function spacingKind(
  block: PubLeafletPagesLinearDocument.Block["block"],
): SpacingKind {
  if (PubLeafletBlocksHeader.isMain(block)) return "heading";
  if (PubLeafletBlocksBlockquote.isMain(block)) return "blockquote";
  if (PubLeafletBlocksHorizontalRule.isMain(block)) return "horizontal-rule";
  if (
    PubLeafletBlocksUnorderedList.isMain(block) ||
    PubLeafletBlocksOrderedList.isMain(block)
  )
    return "list";
  return "other";
}

// Mirrors the editor's ListMarker: each level indents by --list-marker-width
// (38px) past its parent's text, whose marker column is 32px plus the li's 8px
// gap, and a checkbox widens only its own row, not its children's.
function nestedListIndent(parentIsChecklist: boolean) {
  return parentIsChecklist ? "-ml-[22px]" : "-ml-[2px]";
}

function ListItem(props: {
  index: number[];
  pages: (PubLeafletPagesLinearDocument.Main | PubLeafletPagesCanvas.Main)[];
  item: PubLeafletBlocksUnorderedList.ListItem;
  did: string;
  className?: string;
  bskyPostData: AppBskyFeedDefs.PostView[];
  standardSitePostData: StandardSitePostData[];
  standardSitePublicationData?: StandardSitePublicationData[];
  pollData: PollData[];
  pageId?: string;
  footnoteIndexMap?: Map<string, number>;
}) {
  let isChecklist = props.item.checked !== undefined;
  let children = props.item.children?.length ? (
    <ul className={nestedListIndent(isChecklist)}>
      {props.item.children.map((child, index) => (
        <ListItem
          pages={props.pages}
          pollData={props.pollData}
          bskyPostData={props.bskyPostData}
          standardSitePostData={props.standardSitePostData}
          standardSitePublicationData={props.standardSitePublicationData}
          index={[...props.index, index]}
          item={child}
          did={props.did}
          key={index}
          className={props.className}
          pageId={props.pageId}
          footnoteIndexMap={props.footnoteIndexMap}
        />
      ))}
    </ul>
  ) : null;
  let orderedChildren = props.item.orderedListChildren?.children?.length ? (
    <ol className={nestedListIndent(isChecklist)}>
      {props.item.orderedListChildren.children.map((child, index) => (
        <OrderedListItem
          pages={props.pages}
          pollData={props.pollData}
          bskyPostData={props.bskyPostData}
          standardSitePostData={props.standardSitePostData}
          standardSitePublicationData={props.standardSitePublicationData}
          index={[...props.index, index]}
          item={child}
          did={props.did}
          key={index}
          className={props.className}
          pageId={props.pageId}
          startIndex={props.item.orderedListChildren?.startIndex}
          footnoteIndexMap={props.footnoteIndexMap}
        />
      ))}
    </ol>
  ) : null;
  return (
    <li className={`pb-0! flex flex-row gap-2`}>
      {/* One box for the marker and the checkbox, so the li's gap only
          separates them from the content — as in the editor's ListMarker. The
          checkbox rides a zero-height line 12px in (h-3 + pt-[12px]) to sit on
          the first text line; mt-1 stands in for the top margin the published
          renderer puts on the content block instead of the row. */}
      <div className="flex shrink-0">
        <div className="flex justify-end w-8 shrink-0">
          <div
            className={`listMarker shrink-0 mr-3 z-1 mt-[14px] h-[5px] w-[5px] ${props.item.content?.$type !== "null" ? "rounded-full bg-secondary" : ""}`}
          />
        </div>
        {isChecklist && (
          <div
            className={`shrink-0 flex items-center h-3 mt-1 pt-[12px] pr-2 ${props.item.checked ? "text-accent-contrast" : "text-border"}`}
          >
            {props.item.checked ? <CheckboxChecked /> : <CheckboxEmpty />}
          </div>
        )}
      </div>
      <div className="flex flex-col w-full min-w-0">
        <Block
          pollData={props.pollData}
          pages={props.pages}
          bskyPostData={props.bskyPostData}
          standardSitePostData={props.standardSitePostData}
          standardSitePublicationData={props.standardSitePublicationData}
          block={{ block: props.item.content }}
          did={props.did}
          isList
          index={props.index}
          pageId={props.pageId}
          footnoteIndexMap={props.footnoteIndexMap}
        />
        {children}
        {orderedChildren}
      </div>
    </li>
  );
}

function OrderedListItem(props: {
  index: number[];
  pages: (PubLeafletPagesLinearDocument.Main | PubLeafletPagesCanvas.Main)[];
  item: PubLeafletBlocksOrderedList.ListItem;
  did: string;
  className?: string;
  bskyPostData: AppBskyFeedDefs.PostView[];
  standardSitePostData: StandardSitePostData[];
  standardSitePublicationData?: StandardSitePublicationData[];
  pollData: PollData[];
  pageId?: string;
  startIndex?: number;
  footnoteIndexMap?: Map<string, number>;
}) {
  const calculatedIndex =
    (props.startIndex || 1) + props.index[props.index.length - 1];
  let isChecklist = props.item.checked !== undefined;
  let children = props.item.children?.length ? (
    <ol className={nestedListIndent(isChecklist)}>
      {props.item.children.map((child, index) => (
        <OrderedListItem
          pages={props.pages}
          pollData={props.pollData}
          bskyPostData={props.bskyPostData}
          standardSitePostData={props.standardSitePostData}
          standardSitePublicationData={props.standardSitePublicationData}
          index={[...props.index, index]}
          item={child}
          did={props.did}
          key={index}
          className={props.className}
          pageId={props.pageId}
          startIndex={props.startIndex}
          footnoteIndexMap={props.footnoteIndexMap}
        />
      ))}
    </ol>
  ) : null;
  let unorderedChildren = props.item.unorderedListChildren?.children?.length ? (
    <ul className={nestedListIndent(isChecklist)}>
      {props.item.unorderedListChildren.children.map((child, index) => (
        <ListItem
          pages={props.pages}
          pollData={props.pollData}
          bskyPostData={props.bskyPostData}
          standardSitePostData={props.standardSitePostData}
          standardSitePublicationData={props.standardSitePublicationData}
          index={[...props.index, index]}
          item={child}
          did={props.did}
          key={index}
          className={props.className}
          pageId={props.pageId}
          footnoteIndexMap={props.footnoteIndexMap}
        />
      ))}
    </ul>
  ) : null;
  return (
    <li className={`pb-0! flex flex-row gap-2`}>
      <div className="flex shrink-0">
        <div className="listMarker shrink-0 w-8 text-right z-1 mt-[4px]">
          {calculatedIndex}.
        </div>
        {isChecklist && (
          <div
            className={`shrink-0 flex items-center h-3 mt-1 pt-[12px] pr-2 ${props.item.checked ? "text-accent-contrast" : "text-border"}`}
          >
            {props.item.checked ? <CheckboxChecked /> : <CheckboxEmpty />}
          </div>
        )}
      </div>
      <div className="flex flex-col w-full min-w-0">
        <Block
          pollData={props.pollData}
          pages={props.pages}
          bskyPostData={props.bskyPostData}
          standardSitePostData={props.standardSitePostData}
          standardSitePublicationData={props.standardSitePublicationData}
          block={{ block: props.item.content }}
          did={props.did}
          isList
          index={props.index}
          pageId={props.pageId}
          footnoteIndexMap={props.footnoteIndexMap}
        />
        {children}
        {unorderedChildren}
      </div>
    </li>
  );
}
