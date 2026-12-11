import {
  DEFAULT_REPLY_BUTTON_TEXT,
  DEFAULT_REPLY_PROMPT_TEXT,
} from "components/Blocks/ReplyBlock/constants";
import { DEFAULT_QUESTIONS_BUTTON_TEXT } from "components/Blocks/QuestionsBlock/constants";
import { interactionBlockAnchor } from "src/utils/interactionBlockAnchor";
import {
  Body,
  Column,
  Heading as ReactEmailHeading,
  Hr,
  Html,
  Img,
  Section,
  Row,
  CodeBlock as ReactEmailCodeBlock,
  dracula,
} from "@react-email/components";
import type { PrismLanguage } from "@react-email/code-block";
import { UnicodeString, type $Typed, type AppBskyFeedDefs } from "@atproto/api";
import React, { Fragment, type CSSProperties } from "react";
import {
  PubLeafletBlocksBlockquote,
  PubLeafletBlocksBskyPost,
  PubLeafletBlocksButton,
  PubLeafletBlocksCode,
  PubLeafletBlocksHeader,
  PubLeafletBlocksHorizontalRule,
  PubLeafletBlocksImage,
  PubLeafletBlocksImageGallery,
  PubLeafletBlocksMembersOnlyDelimiter,
  PubLeafletBlocksOrderedList,
  PubLeafletBlocksStandardSitePost,
  PubLeafletBlocksStandardSitePublication,
  PubLeafletBlocksText,
  PubLeafletBlocksUnorderedList,
  PubLeafletBlocksWebsite,
  PubLeafletPagesCanvas,
  PubLeafletPagesLinearDocument,
  PubLeafletRichtextFacet,
} from "lexicons/api";
import { blobRefToSrc } from "src/utils/blobRefToSrc";
import { matchBlock, type BlockHandlers } from "src/utils/blockDispatch";
import { canvasBlockOrder } from "src/utils/canvasBlockOrder";
import { canvasBlockBlocks } from "src/utils/pageBlocksInOrder";
import { normalizePageLinkDisplay } from "src/utils/pageLinkDisplay";
import { pageRecordTextBlocks } from "src/utils/pageRecordTextBlocks";
import { atUriToUrl, didToBlueskyUrl } from "src/utils/mentionUtils";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { emailPropsFromPublication } from "./fromPublication";
import {
  bgcolorAttr,
  defaultEmailTheme,
  LeafletWatermark,
  Link,
  MailHead,
  makeEmailIconUrl,
  makeStaticUrl,
  mixRgb,
  Paragraph,
  renderTextWithBreaks,
  rgbHex,
  resolveColors,
  type EmailTheme,
  type ResolvedColors,
} from "./shared";
import { BskyPostEmailBlock } from "./bskyPost";
import {
  StandardSitePostEmailBlock,
  StandardSitePublicationEmailBlock,
} from "./standardSiteBlocks";
import type { StandardSitePostData } from "app/api/rpc/[command]/get_standard_site_posts";
import type { StandardSitePublicationData } from "app/api/rpc/[command]/get_standard_site_publications";
import { supabaseServerClient } from "supabase/serverClient";
import type { EmailRenderImage } from "src/emailRender/spec";

/** A document page as both the broadcast's record and the preview's draft conversion produce it. */
export type PostEmailPage =
  | $Typed<PubLeafletPagesLinearDocument.Main>
  | $Typed<PubLeafletPagesCanvas.Main>;

type PostEmailProps = {
  publicationName: string;
  publicationUrl: string;
  postTitle: string;
  postDescription?: string;
  /**
   * The post on the web. Omitted for email-only posts, which have no web page:
   * the title, blocks and footer then render without links out to it.
   */
  postUrl?: string;
  authorName?: string;
  publishedAtLabel?: string;
  blocks: PubLeafletPagesLinearDocument.Block[];
  /**
   * Used to build absolute URLs for `pub.leaflet.blocks.image` blob refs via
   * the /api/atproto_images proxy. Preview renders from drafts may encode a
   * direct URL in the blob ref's $link instead — we pass those through.
   */
  did: string;
  /**
   * Every page of the document, so `pub.leaflet.blocks.page` blocks can show
   * the linked sub-page's opening lines. Blocks whose page is missing render
   * nothing, matching the published web page.
   */
  pages?: PostEmailPage[];
  /**
   * If omitted the template renders a "(preview)" footer in place of the
   * real unsubscribe link — used by the Phase 4 preview-send path.
   */
  unsubscribeUrl?: string;
  manageUrl?: string;
  /**
   * Absolute URL used to resolve bundled /email-assets/* images. Postmark
   * fetches `<img src>` verbatim so these must be absolute in outgoing mail.
   */
  assetsBaseUrl: string;
  theme?: EmailTheme;
  /**
   * Set for non-member recipients of a gated post: renders a "subscribe to
   * see the full content" box after the (truncated) blocks. Email can't open
   * the site's join modal, so it always links out to the join page.
   */
  membersUpsell?: {
    joinUrl: string;
    startingPrice?: string | null;
  };
  /**
   * Set for recipients reached by an early-access post's wider release:
   * renders a note above the post saying it was in early access, linking to
   * the membership page to get early access next time.
   */
  widerReleaseNote?: { upgradeUrl: string };
  /**
   * Hydrated Bluesky posts for `pub.leaflet.blocks.bskyPost` blocks, keyed
   * by post URI. Blocks whose post is missing (hydration failed, post
   * deleted/blocked) fall back to the "not supported" card.
   */
  bskyPosts?: Record<string, AppBskyFeedDefs.PostView>;
  /**
   * Hydrated data for `pub.leaflet.blocks.standardSitePost` /
   * `standardSitePublication` blocks, keyed by AT-URI. Blocks whose reference
   * is missing render the same "not found" notice as the published web page.
   */
  standardSitePosts?: Record<string, StandardSitePostData>;
  standardSitePublications?: Record<string, StandardSitePublicationData>;
  /**
   * AT-URI of the publication this email is sent from. A standardSitePost
   * block referencing a post in this same publication hides its publication
   * footer, matching the web renderer.
   */
  currentPublicationUri?: string;
  /**
   * The post's first page is a canvas, which has no linear body: the email
   * shows it as the `root` render image between "See full post" buttons.
   */
  canvasPost?: boolean;
  /**
   * Canvases pre-rendered to images, by the ids
   * collectEmailRenderTargets assigns. Anything missing falls back to its
   * HTML rendering.
   */
  renderImages?: Record<string, EmailRenderImage>;
};

const drawerUrl = (base: string, drawer: "quotes" | "comments") => {
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}interactionDrawer=${drawer}`;
};

// The same ?page= deep link the published post's page-link anchors use; the
// post page reads it on load to open that sub-page next to the body.
const pageUrl = (base: string, pageId: string) => {
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}page=${encodeURIComponent(pageId)}`;
};

const textBlock = (
  plaintext: string,
  facets?: PubLeafletRichtextFacet.Main[],
): PubLeafletPagesLinearDocument.Block => ({
  $type: "pub.leaflet.pages.linearDocument#block",
  block: { $type: "pub.leaflet.blocks.text", plaintext, facets },
});

const headingBlock = (
  plaintext: string,
  level: number,
): PubLeafletPagesLinearDocument.Block => ({
  $type: "pub.leaflet.pages.linearDocument#block",
  block: { $type: "pub.leaflet.blocks.header", plaintext, level },
});

const facet = (
  byteStart: number,
  byteEnd: number,
  features: PubLeafletRichtextFacet.Main["features"],
): PubLeafletRichtextFacet.Main => ({
  $type: "pub.leaflet.richtext.facet",
  index: { byteStart, byteEnd },
  features,
});

const bskyPostBlock = (
  rkey: string,
  view?: "media",
): PubLeafletPagesLinearDocument.Block => ({
  $type: "pub.leaflet.pages.linearDocument#block",
  block: {
    $type: "pub.leaflet.blocks.bskyPost",
    postRef: {
      uri: `at://did:plc:preview/app.bsky.feed.post/${rkey}`,
      cid: "preview",
    },
    view,
  },
});

const galleryImage = (
  width: number,
  height: number,
  label: string,
): PubLeafletBlocksImageGallery.Image => ({
  $type: "pub.leaflet.blocks.imageGallery#image",
  image: {
    ref: { $link: `https://placehold.co/${width}x${height}/png?text=${label}` },
  } as unknown as PubLeafletBlocksImageGallery.Image["image"],
  aspectRatio: { width, height },
  alt: `placeholder ${label}`,
});

const galleryBlock = (
  format: "grid" | "carousel" | "strip" | "masonry",
  images: PubLeafletBlocksImageGallery.Image[],
): PubLeafletPagesLinearDocument.Block => ({
  $type: "pub.leaflet.pages.linearDocument#block",
  block: { $type: "pub.leaflet.blocks.imageGallery", format, images },
});

const previewBskyAuthor = {
  did: "did:plc:preview",
  handle: "leaflet.pub",
  displayName: "Leaflet Preview",
  avatar: "https://placehold.co/80x80/png",
};

const previewBskyPost = (
  rkey: string,
  post: Partial<AppBskyFeedDefs.PostView>,
): [string, AppBskyFeedDefs.PostView] => {
  const uri = `at://did:plc:preview/app.bsky.feed.post/${rkey}`;
  return [
    uri,
    {
      $type: "app.bsky.feed.defs#postView",
      uri,
      cid: "preview",
      author: previewBskyAuthor,
      record: {
        $type: "app.bsky.feed.post",
        text: "A plain preview post.",
        createdAt: "2026-01-05T17:00:00.000Z",
      },
      indexedAt: "2026-01-05T17:00:00.000Z",
      ...post,
    },
  ];
};

// Fixture posts for `npm run email:dev`, covering each embed degradation.
// Production sends look posts up by their real at:// URIs, so these preview
// URIs can never collide with sent content.
const previewBskyPosts: Record<string, AppBskyFeedDefs.PostView> =
  Object.fromEntries([
    previewBskyPost("text", {
      record: {
        $type: "app.bsky.feed.post",
        text: "Check out https://leaflet.pub for more.\nNewlines become breaks.",
        facets: [
          {
            index: { byteStart: 10, byteEnd: 29 },
            features: [
              {
                $type: "app.bsky.richtext.facet#link",
                uri: "https://leaflet.pub",
              },
            ],
          },
        ],
        createdAt: "2026-01-05T17:00:00.000Z",
      },
      replyCount: 3,
      quoteCount: 2,
    }),
    previewBskyPost("image", {
      record: {
        $type: "app.bsky.feed.post",
        text: "A post with a single image.",
        createdAt: "2026-01-05T17:00:00.000Z",
      },
      embed: {
        $type: "app.bsky.embed.images#view",
        images: [
          {
            thumb: "https://placehold.co/600x400/png",
            fullsize: "https://placehold.co/1200x800/png",
            alt: "placeholder",
          },
        ],
      },
    }),
    previewBskyPost("multiimage", {
      record: {
        $type: "app.bsky.feed.post",
        text: "A post with four images.",
        createdAt: "2026-01-05T17:00:00.000Z",
      },
      embed: {
        $type: "app.bsky.embed.images#view",
        images: Array.from({ length: 4 }, (_, i) => ({
          thumb: `https://placehold.co/600x400/png?text=${i + 1}`,
          fullsize: `https://placehold.co/1200x800/png?text=${i + 1}`,
          alt: `placeholder ${i + 1}`,
        })),
      },
    }),
    previewBskyPost("external", {
      record: {
        $type: "app.bsky.feed.post",
        text: "A post with a link card.",
        createdAt: "2026-01-05T17:00:00.000Z",
      },
      embed: {
        $type: "app.bsky.embed.external#view",
        external: {
          uri: "https://leaflet.pub",
          title: "Leaflet",
          description:
            "Shared writing and social publishing, with a description long enough to exercise the two-line clamp on the external card.",
          thumb: "https://placehold.co/240x240/png",
        },
      },
    }),
    previewBskyPost("quote", {
      record: {
        $type: "app.bsky.feed.post",
        text: "Quoting another post.",
        createdAt: "2026-01-05T17:00:00.000Z",
      },
      embed: {
        $type: "app.bsky.embed.record#view",
        record: {
          $type: "app.bsky.embed.record#viewRecord",
          uri: "at://did:plc:preview/app.bsky.feed.post/quoted",
          cid: "preview",
          author: previewBskyAuthor,
          value: {
            $type: "app.bsky.feed.post",
            text: "The quoted post's text.",
            createdAt: "2026-01-04T17:00:00.000Z",
          },
          indexedAt: "2026-01-04T17:00:00.000Z",
        },
      },
    }),
    previewBskyPost("video", {
      record: {
        $type: "app.bsky.feed.post",
        text: "A post with a video.",
        createdAt: "2026-01-05T17:00:00.000Z",
      },
      embed: {
        $type: "app.bsky.embed.video#view",
        cid: "preview",
        playlist: "https://example.com/playlist.m3u8",
        thumbnail: "https://placehold.co/640x360/png",
        alt: "video placeholder",
      },
    }),
    previewBskyPost("labeled", {
      record: {
        $type: "app.bsky.feed.post",
        text: "A labeled post — the media is replaced with an info box.",
        createdAt: "2026-01-05T17:00:00.000Z",
      },
      labels: [
        {
          src: "did:plc:moderation",
          uri: "at://did:plc:preview/app.bsky.feed.post/labeled",
          val: "graphic-media",
          cts: "2026-01-05T17:00:00.000Z",
        },
      ],
      embed: {
        $type: "app.bsky.embed.images#view",
        images: [
          {
            thumb: "https://placehold.co/600x400/png",
            fullsize: "https://placehold.co/1200x800/png",
            alt: "placeholder",
          },
        ],
      },
    }),
    previewBskyPost("optout", {
      author: {
        ...previewBskyAuthor,
        labels: [
          {
            src: "did:plc:preview",
            uri: "at://did:plc:preview/app.bsky.actor.profile/self",
            val: "!no-unauthenticated",
            cts: "2026-01-05T17:00:00.000Z",
          },
        ],
      },
      record: {
        $type: "app.bsky.feed.post",
        text: "This text should not render — the author opted out.",
        createdAt: "2026-01-05T17:00:00.000Z",
      },
    }),
  ]);

const standardSitePostBlock = (
  rkey: string,
  size?: "large" | "medium" | "small",
): PubLeafletPagesLinearDocument.Block => ({
  $type: "pub.leaflet.pages.linearDocument#block",
  block: {
    $type: "pub.leaflet.blocks.standardSitePost",
    uri: `at://did:plc:preview/site.standard.document/${rkey}`,
    size,
  },
});

const previewStandardSitePublication: StandardSitePublicationData = {
  uri: "at://did:plc:preview/site.standard.publication/3previewpub",
  record: {
    $type: "site.standard.publication",
    name: "Example Publication",
    url: "https://example.leaflet.pub",
    description:
      "A publication about examples, with enough description text that it wraps onto several lines and exercises the three-line clamp on the card.",
  },
  author: {
    did: "did:plc:preview",
    handle: "example.leaflet.pub",
    displayName: "Example Author",
  },
};

const previewCoverImage = {
  ref: { $link: "https://placehold.co/800x800/png" },
} as unknown as NonNullable<StandardSitePostData["record"]["coverImage"]>;

const previewStandardSitePost = (
  rkey: string,
  record: Partial<StandardSitePostData["record"]>,
): [string, StandardSitePostData] => {
  const uri = `at://did:plc:preview/site.standard.document/${rkey}`;
  return [
    uri,
    {
      uri,
      record: {
        $type: "site.standard.document",
        title: "A referenced post",
        description:
          "The description of the referenced post, long enough to wrap onto a few lines so the clamp is visible in the preview.",
        publishedAt: "2026-01-05T17:00:00.000Z",
        site: "https://example.leaflet.pub",
        path: `/${rkey}`,
        ...record,
      },
      publication: {
        uri: previewStandardSitePublication.uri,
        record: previewStandardSitePublication.record,
      },
      author: previewStandardSitePublication.author,
      contributors: [],
      commentsCount: 0,
      mentionsCount: 0,
      recommendsCount: 0,
    },
  ];
};

// Fixture posts for `npm run email:dev`, one per block size. Production sends
// look posts up by their real at:// URIs, so these can never collide.
const previewStandardSitePosts: Record<string, StandardSitePostData> =
  Object.fromEntries([
    previewStandardSitePost("small", { title: "A small referenced post" }),
    previewStandardSitePost("medium", {
      title: "A medium post with a cover image",
      coverImage: previewCoverImage,
    }),
    previewStandardSitePost("large", {
      title: "A large post with a cover image",
      coverImage: previewCoverImage,
    }),
  ]);

const defaultProps: PostEmailProps = {
  publicationName: "Publication",
  publicationUrl: "https://leaflet.pub",
  postTitle: "Post Title Here",
  postDescription: "Hello this is a description of everything that is to come",
  postUrl: "https://leaflet.pub",
  authorName: "author",
  publishedAtLabel: "Jan 1, 2026",
  assetsBaseUrl: "https://leaflet.pub/",
  did: "did:plc:example",
  blocks: [
    textBlock(
      "This would be the post. I'll give it a little lorem ipsum to make it look longer so i don't forget which thing is what.",
    ),
    headingBlock("This is a Title", 1),
    textBlock(
      "We'll keep it nice and separate so we can see what it looks like. Also bold, italic, underlined, struck, code, a link, and a mention to @leaflet.pub.",
      [
        facet(71, 75, [{ $type: "pub.leaflet.richtext.facet#bold" }]),
        facet(77, 83, [{ $type: "pub.leaflet.richtext.facet#italic" }]),
        facet(85, 95, [{ $type: "pub.leaflet.richtext.facet#underline" }]),
        facet(97, 103, [{ $type: "pub.leaflet.richtext.facet#strikethrough" }]),
        facet(105, 109, [{ $type: "pub.leaflet.richtext.facet#code" }]),
        facet(111, 117, [
          {
            $type: "pub.leaflet.richtext.facet#link",
            uri: "https://leaflet.pub",
          },
        ]),
        facet(136, 148, [
          {
            $type: "pub.leaflet.richtext.facet#didMention",
            did: "did:plc:x2xmijn2egk5g67u3cwkddzy",
          },
        ]),
      ],
    ),
    headingBlock("And a Header", 2),
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: {
        $type: "pub.leaflet.blocks.unorderedList",
        children: [
          {
            content: { $type: "pub.leaflet.blocks.text", plaintext: "fruits" },
            children: [
              {
                content: {
                  $type: "pub.leaflet.blocks.text",
                  plaintext: "apple",
                },
              },
              {
                content: {
                  $type: "pub.leaflet.blocks.text",
                  plaintext: "banana",
                },
              },
            ],
          },
          {
            content: {
              $type: "pub.leaflet.blocks.text",
              plaintext: "veggies",
            },
          },
        ],
      },
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: {
        $type: "pub.leaflet.blocks.blockquote",
        plaintext: "A quote of some kind.",
      },
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: {
        $type: "pub.leaflet.blocks.code",
        plaintext: "const x = 1;",
        language: "javascript",
      },
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: {
        $type: "pub.leaflet.blocks.website",
        src: "https://example.com",
        title: "Link Title Here",
        description: "Description on the link",
      },
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: { $type: "pub.leaflet.blocks.page", id: "preview-subpage" },
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: { $type: "pub.leaflet.blocks.page", id: "preview-canvas" },
    },
    // No fixture page for this id — renders nothing, like the web.
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: { $type: "pub.leaflet.blocks.page", id: "preview-missing" },
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: {
        $type: "pub.leaflet.blocks.button",
        text: "Click me",
        url: "https://leaflet.pub",
      },
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      alignment: "lex:pub.leaflet.pages.linearDocument#textAlignLeft",
      block: {
        $type: "pub.leaflet.blocks.button",
        text: "Aligned left",
        url: "https://leaflet.pub",
      },
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      alignment: "lex:pub.leaflet.pages.linearDocument#textAlignRight",
      block: {
        $type: "pub.leaflet.blocks.button",
        text: "Aligned right",
        url: "https://leaflet.pub",
      },
    },
    {
      ...textBlock("This text is centered."),
      alignment: "lex:pub.leaflet.pages.linearDocument#textAlignCenter",
    },
    {
      ...textBlock("This text is right-aligned."),
      alignment: "lex:pub.leaflet.pages.linearDocument#textAlignRight",
    },
    {
      ...headingBlock("Centered heading", 2),
      alignment: "lex:pub.leaflet.pages.linearDocument#textAlignCenter",
    },
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: { $type: "pub.leaflet.blocks.horizontalRule" },
    },
    bskyPostBlock("text"),
    bskyPostBlock("image"),
    bskyPostBlock("multiimage"),
    bskyPostBlock("external"),
    bskyPostBlock("quote"),
    bskyPostBlock("video"),
    bskyPostBlock("image", "media"),
    bskyPostBlock("video", "media"),
    bskyPostBlock("labeled"),
    bskyPostBlock("optout"),
    // No fixture post for this URI — exercises the deleted/unfetched fallback.
    bskyPostBlock("deleted"),
    standardSitePostBlock("small", "small"),
    standardSitePostBlock("medium", "medium"),
    standardSitePostBlock("large", "large"),
    // No fixture for this URI — exercises the "Post not found." fallback.
    standardSitePostBlock("missing"),
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: {
        $type: "pub.leaflet.blocks.standardSitePublication",
        uri: previewStandardSitePublication.uri,
      },
    },
    galleryBlock("grid", [
      galleryImage(600, 400, "1"),
      galleryImage(400, 600, "2"),
      galleryImage(500, 500, "3"),
      galleryImage(600, 400, "4"),
      galleryImage(600, 300, "5"),
    ]),
    galleryBlock("masonry", [
      galleryImage(600, 400, "1"),
      galleryImage(400, 600, "2"),
      galleryImage(500, 500, "3"),
      galleryImage(400, 700, "4"),
      galleryImage(600, 300, "5"),
      galleryImage(600, 450, "6"),
    ]),
    galleryBlock("strip", [
      galleryImage(1200, 800, "1"),
      galleryImage(1200, 600, "2"),
      galleryImage(1200, 900, "3"),
    ]),
    galleryBlock("carousel", [
      galleryImage(1200, 800, "1"),
      galleryImage(1200, 800, "2"),
      galleryImage(1200, 800, "3"),
      galleryImage(1200, 800, "4"),
    ]),
    // Single-image carousel — no "+N more" indicator.
    galleryBlock("carousel", [galleryImage(1200, 800, "solo")]),
    {
      $type: "pub.leaflet.pages.linearDocument#block",
      block: { $type: "pub.leaflet.blocks.math" },
    },
  ],
  pages: [
    {
      $type: "pub.leaflet.pages.linearDocument",
      id: "preview-subpage",
      blocks: [
        headingBlock("A sub-page with a title", 2),
        textBlock(
          "The first few lines of the page show up in the card, with bold and a link kept intact.",
          [
            facet(58, 62, [{ $type: "pub.leaflet.richtext.facet#bold" }]),
            facet(69, 73, [
              {
                $type: "pub.leaflet.richtext.facet#link",
                uri: "https://leaflet.pub",
              },
            ]),
          ],
        ),
        textBlock("A third line, and then it stops."),
        textBlock("This fourth line is never shown."),
      ],
    },
    {
      $type: "pub.leaflet.pages.canvas",
      id: "preview-canvas",
      blocks: [
        {
          $type: "pub.leaflet.pages.canvas#block",
          x: 0,
          y: 0,
          width: 200,
          block: {
            $type: "pub.leaflet.blocks.text",
            plaintext: "A note on a canvas page",
          },
        },
      ],
    },
  ],
  bskyPosts: previewBskyPosts,
  standardSitePosts: previewStandardSitePosts,
  standardSitePublications: {
    [previewStandardSitePublication.uri]: previewStandardSitePublication,
  },
};

const BLOCK_MARGIN_TOP = 4;
const BLOCK_MARGIN_BOTTOM = 16;
const BLOCK_MARGIN = `${BLOCK_MARGIN_TOP}px 0 ${BLOCK_MARGIN_BOTTOM}px`;
const IMAGE_MARGIN = `${BLOCK_MARGIN_TOP}px auto ${BLOCK_MARGIN_BOTTOM}px`;
const HEADING_MARGIN = `${BLOCK_MARGIN_TOP}px 0 0`;
const HEADING_FONT_SIZE_PX: Record<1 | 2 | 3, number> = {
  1: 26,
  2: 18,
  3: 16,
};

export const PostEmail = (props: Partial<PostEmailProps> = {}) => {
  const p: PostEmailProps = { ...defaultProps, ...props };
  const theme = p.theme ?? defaultEmailTheme;
  const c = resolveColors(theme);
  const staticUrl = makeStaticUrl(p.assetsBaseUrl);
  const byline = [p.authorName, p.publishedAtLabel].filter(Boolean).join(" | ");

  const accentLink: CSSProperties = {
    color: theme.accentBackground,
    textDecoration: "none",
    fontFamily: theme.bodyFont,
  };

  return (
    <Html>
      <MailHead>
        {/* Mobile-only padding tightening. Apple Mail, iOS Mail, Gmail web,
            and most other clients honor @media in <head>; Outlook desktop
            ignores it and keeps the wider inline padding, which is fine
            (it's a desktop client). !important is required so the
            media-query rule beats the inline `style.padding`. */}
        <style>{`
          @media only screen and (max-width: 480px) {
            .email-page-pad { padding: 0 !important; }
            .email-card-pad { padding: 12px !important; }
          }
        `}</style>
      </MailHead>
      <Body
        style={{
          backgroundColor: theme.backgroundColor,
          color: theme.primary,
          fontFamily: theme.bodyFont,
          margin: 0,
          padding: 0,
        }}
      >
        {/* Page-background wrapper. Gmail strips/replaces <body> styling, so
            we paint the background on this table's <td> using both the
            bgcolor HTML attribute (Outlook/Gmail bulletproof) and a
            backgroundColor style (everything else). */}
        <table
          role="presentation"
          width="100%"
          cellPadding={0}
          cellSpacing={0}
          border={0}
          bgcolor={theme.backgroundColor}
          style={{
            width: "100%",
            backgroundColor: theme.backgroundColor,
          }}
        >
          <tbody>
            <tr>
              <td
                align="center"
                className="email-page-pad"
                {...bgcolorAttr(theme.backgroundColor)}
                style={{
                  backgroundColor: theme.backgroundColor,
                  padding: "24px 16px",
                }}
              >
                {/* Responsive width: `width="100%"` lets the card fill its
                    container, and `max-width: pageWidth` caps it on wider
                    viewports. This keeps it readable at the publication's
                    page width on desktop while shrinking gracefully when
                    the email is viewed in a narrow window (e.g. Apple Mail
                    desktop resized below the page width). Outlook desktop
                    ignores `max-width` and will render full-width — that's
                    a known tradeoff for the simpler markup. */}
                <table
                  role="presentation"
                  align="center"
                  className="email-card-table"
                  width="100%"
                  cellPadding={0}
                  cellSpacing={0}
                  border={0}
                  style={{
                    width: "100%",
                    maxWidth: theme.pageWidth,
                    margin: "0 auto",
                  }}
                >
                  <tbody>
                    <tr>
                      <td
                        className="email-card-pad"
                        {...(theme.showPageBackground
                          ? bgcolorAttr(theme.pageBackground)
                          : {})}
                        style={{
                          backgroundColor: theme.showPageBackground
                            ? theme.pageBackground
                            : undefined,
                          border: theme.showPageBackground
                            ? `1px solid ${c.border}`
                            : undefined,
                          borderRadius: 8,
                          padding: "20px 24px",
                        }}
                      >
                        {p.widerReleaseNote ? (
                          <WiderReleaseNote
                            upgradeUrl={p.widerReleaseNote.upgradeUrl}
                            theme={theme}
                            colors={c}
                          />
                        ) : null}

                        <Link
                          href={p.publicationUrl}
                          style={{
                            ...accentLink,
                            fontWeight: "bold",
                            fontSize: 16,
                          }}
                        >
                          {p.publicationName}
                        </Link>

                        <ReactEmailHeading
                          as="h1"
                          style={{
                            color: theme.primary,
                            fontFamily: theme.headingFont,
                            fontWeight: "bold",
                            fontSize: 26,
                            lineHeight: 1.2,
                            margin: "8px 0 0",
                          }}
                        >
                          <Link
                            href={p.postUrl}
                            style={{
                              color: theme.primary,
                              fontFamily: theme.headingFont,
                              textDecoration: "none",
                            }}
                          >
                            {p.postTitle}
                          </Link>
                        </ReactEmailHeading>

                        {p.postDescription ? (
                          <Paragraph
                            style={{
                              color: c.secondary,
                              fontFamily: theme.bodyFont,
                              fontSize: 16,
                              fontStyle: "italic",
                              lineHeight: 1.4,
                              margin: "4px 0 0",
                            }}
                          >
                            {p.postDescription}
                          </Paragraph>
                        ) : null}

                        {byline ? (
                          <Section
                            style={{ margin: "12px 0 28px", minWidth: "100%" }}
                          >
                            <Row style={{ minWidth: "100%" }}>
                              <Column style={{ verticalAlign: "middle" }}>
                                <Paragraph
                                  style={{
                                    color: c.tertiary,
                                    fontFamily: theme.bodyFont,
                                    fontSize: 14,
                                    lineHeight: 1.4,
                                    margin: 0,
                                  }}
                                >
                                  {byline}
                                </Paragraph>
                              </Column>
                              {p.postUrl ? (
                                <>
                                  <Column style={{ width: 12 }} />
                                  <Column
                                    style={{
                                      width: 16,
                                      verticalAlign: "middle",
                                    }}
                                  >
                                    <Link
                                      href={drawerUrl(p.postUrl, "quotes")}
                                      style={accentLink}
                                    >
                                      <Img
                                        width={16}
                                        height={16}
                                        src={makeEmailIconUrl(
                                          p.assetsBaseUrl,
                                          "quote",
                                          theme.accentBackground,
                                        )}
                                        alt="See quotes"
                                      />
                                    </Link>
                                  </Column>
                                  <Column style={{ width: 8 }} />
                                  <Column
                                    style={{
                                      width: 16,
                                      verticalAlign: "middle",
                                    }}
                                  >
                                    <Link
                                      href={drawerUrl(p.postUrl, "comments")}
                                      style={accentLink}
                                    >
                                      <Img
                                        width={16}
                                        height={16}
                                        src={makeEmailIconUrl(
                                          p.assetsBaseUrl,
                                          "comment",
                                          theme.accentBackground,
                                        )}
                                        alt="See comments"
                                      />
                                    </Link>
                                  </Column>
                                </>
                              ) : null}
                            </Row>
                          </Section>
                        ) : null}

                        {p.canvasPost ? (
                          <CanvasPostBody
                            image={p.renderImages?.root}
                            postUrl={p.postUrl}
                            postTitle={p.postTitle}
                            theme={theme}
                          />
                        ) : null}

                        {p.blocks.map((b, i) => (
                          <BlockRenderer
                            key={i}
                            renderImages={p.renderImages}
                            block={b.block}
                            alignment={b.alignment}
                            // Matches the published page's block anchor id
                            // (PostContent renders each root-page block with
                            // id={index}), so emails can deep-link to a block.
                            blockUrl={p.postUrl && `${p.postUrl}#${i}`}
                            did={p.did}
                            assetsBaseUrl={p.assetsBaseUrl}
                            theme={theme}
                            colors={c}
                            postUrl={p.postUrl}
                            pages={p.pages}
                            bskyPosts={p.bskyPosts}
                            standardSitePosts={p.standardSitePosts}
                            standardSitePublications={
                              p.standardSitePublications
                            }
                            currentPublicationUri={p.currentPublicationUri}
                          />
                        ))}

                        {p.membersUpsell ? (
                          <MembersUpsell
                            publicationName={p.publicationName}
                            joinUrl={p.membersUpsell.joinUrl}
                            startingPrice={p.membersUpsell.startingPrice}
                            theme={theme}
                            colors={c}
                          />
                        ) : null}

                        {/* Footer: Gmail won't reliably cascade `text-align` from a
                    wrapping <table>, so each centered row is its own <td
                    align="center"> — the bulletproof email-centering
                    pattern. `min-width: 100%` keeps Gmail iOS from
                    shrink-wrapping the table around the short link text. */}
                        <table
                          role="presentation"
                          width="100%"
                          cellPadding={0}
                          cellSpacing={0}
                          border={0}
                          style={{ width: "100%", minWidth: "100%" }}
                        >
                          <tbody>
                            {p.postUrl ? (
                              <tr>
                                <td align="center" style={{ paddingTop: 16 }}>
                                  <Link
                                    href={p.postUrl}
                                    style={{
                                      ...accentLink,
                                      fontWeight: "bold",
                                      fontSize: 14,
                                      lineHeight: "20px",
                                    }}
                                  >
                                    Read in Browser
                                  </Link>
                                </td>
                              </tr>
                            ) : null}
                            <tr>
                              <td
                                align="center"
                                style={{
                                  color: c.tertiary,
                                  fontFamily: theme.bodyFont,
                                  fontSize: 14,
                                  lineHeight: "20px",
                                  paddingTop: 8,
                                }}
                              >
                                {p.unsubscribeUrl ? (
                                  [
                                    p.manageUrl && {
                                      href: p.manageUrl,
                                      label: "Manage subscription",
                                    },
                                    {
                                      href: p.unsubscribeUrl,
                                      label: "Unsubscribe",
                                    },
                                  ]
                                    .filter((l) => !!l)
                                    .map((l, i) => (
                                      <Fragment key={l.label}>
                                        {i > 0 ? " · " : null}
                                        <Link
                                          href={l.href}
                                          style={{
                                            color: c.tertiary,
                                            fontSize: 14,
                                            lineHeight: "20px",
                                            textDecoration: "underline",
                                          }}
                                        >
                                          {l.label}
                                        </Link>
                                      </Fragment>
                                    ))
                                ) : (
                                  <span style={{ fontStyle: "italic" }}>
                                    (preview — not sent to subscribers)
                                  </span>
                                )}
                              </td>
                            </tr>

                            {/* Spacer */}
                            <tr>
                              <td
                                style={{
                                  fontSize: 0,
                                  height: 16,
                                  lineHeight: "16px",
                                }}
                              >
                                &nbsp;
                              </td>
                            </tr>

                            {/* Horizontal rule above watermark. <hr> margins are
                        flaky in Gmail, so we use a 1px-tall <td> with
                        border-top instead. */}
                            <tr>
                              <td
                                style={{
                                  borderTop: `1px solid ${c.borderLight}`,
                                  fontSize: 0,
                                  height: 1,
                                  lineHeight: "1px",
                                }}
                              >
                                &nbsp;
                              </td>
                            </tr>

                            <tr>
                              <td
                                style={{
                                  fontSize: 0,
                                  height: 12,
                                  lineHeight: "12px",
                                }}
                              >
                                &nbsp;
                              </td>
                            </tr>

                            <tr>
                              <td align="center">
                                <LeafletWatermark
                                  theme={theme}
                                  staticUrl={staticUrl}
                                />
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
      </Body>
    </Html>
  );
};
// `npm run email:dev` renders this default export. Set
// `PREVIEW_PUBLICATION_URI` below to an `at://did:plc:.../pub.leaflet.publication/<rkey>`
// to preview the post template with that publication's name, url, and theme —
// matching what `send_post_broadcast` and `sendPostPreview` resolve at send time.
// Leave it null to render with the static default props.
const PREVIEW_PUBLICATION_URI: string | null = null;
const PostEmailPreview = async () => {
  if (!PREVIEW_PUBLICATION_URI) return <PostEmail />;

  const { data: publication, error } = await supabaseServerClient
    .from("publications")
    .select("record")
    .eq("uri", PREVIEW_PUBLICATION_URI)
    .maybeSingle();

  if (error || !publication) {
    console.warn(
      `[email preview] could not load publication ${PREVIEW_PUBLICATION_URI}:`,
      error?.message ?? "not found",
    );
    return <PostEmail />;
  }

  const pubProps = emailPropsFromPublication(
    normalizePublicationRecord(publication.record),
  );
  return <PostEmail {...pubProps} />;
};

export default PostEmailPreview;

// Map the lexicon's alignment token to a CSS `text-align` value for
// text-like blocks (text, header, blockquote, list). Returns `undefined`
// when no alignment is set so the element inherits the default (left).
const resolveTextAlignment = (
  alignment: string | undefined,
): CSSProperties["textAlign"] => {
  switch (alignment) {
    case "lex:pub.leaflet.pages.linearDocument#textAlignRight":
      return "right";
    case "lex:pub.leaflet.pages.linearDocument#textAlignCenter":
      return "center";
    case "lex:pub.leaflet.pages.linearDocument#textAlignJustify":
      return "justify";
    case "lex:pub.leaflet.pages.linearDocument#textAlignLeft":
      return "left";
    default:
      return undefined;
  }
};

// Map the lexicon's alignment token to a simple left/center/right value
// usable as an HTML `align` attribute. `justify` falls through to `left`
// to match published web behavior (`justify-start` flex). For buttons and
// images we default to `center` when alignment is unset, matching
// PostContent.tsx.
const resolveBlockAlignment = (
  alignment: string | undefined,
): "left" | "center" | "right" => {
  switch (alignment) {
    case "lex:pub.leaflet.pages.linearDocument#textAlignRight":
      return "right";
    case "lex:pub.leaflet.pages.linearDocument#textAlignLeft":
    case "lex:pub.leaflet.pages.linearDocument#textAlignJustify":
      return "left";
    case "lex:pub.leaflet.pages.linearDocument#textAlignCenter":
    default:
      return "center";
  }
};

const BlockRenderer = ({
  block,
  alignment,
  did,
  assetsBaseUrl,
  theme,
  colors,
  postUrl,
  blockUrl,
  pages,
  bskyPosts,
  standardSitePosts,
  standardSitePublications,
  currentPublicationUri,
  renderImages,
}: {
  block: PubLeafletPagesLinearDocument.Block["block"];
  alignment?: string;
  did: string;
  assetsBaseUrl: string;
  theme: EmailTheme;
  colors: ResolvedColors;
  postUrl?: string;
  blockUrl?: string;
  pages?: PostEmailPage[];
  bskyPosts?: Record<string, AppBskyFeedDefs.PostView>;
  standardSitePosts?: Record<string, StandardSitePostData>;
  standardSitePublications?: Record<string, StandardSitePublicationData>;
  currentPublicationUri?: string;
  renderImages?: Record<string, EmailRenderImage>;
}) => {
  const notSupported = () => (
    <BlockNotSupported theme={theme} colors={colors} postUrl={postUrl} />
  );
  const handlers: BlockHandlers<React.ReactNode> = {
    "pub.leaflet.blocks.table": (block) => {
      // Fixed layout remains predictable in email clients. Give short columns
      // less of the available width without letting long values set the width.
      const weights: number[] = [];
      for (const row of block.rows) {
        for (const [i, cell] of row.cells.entries())
          weights[i] = Math.max(
            weights[i] ?? 8,
            Math.min(24, cell.plaintext.length),
          );
      }
      const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
      const renderRow = (
        row: (typeof block.rows)[number],
        key: number,
        header = false,
      ) => (
        <tr key={key}>
          {row.cells.map((cell, i) => {
            const Tag = header ? "th" : "td";
            const align = block.columnAlignments?.[i];
            return (
              <Tag
                key={i}
                scope={header ? "col" : undefined}
                style={{
                  padding: "6px 8px",
                  width: `${(100 * weights[i]) / totalWeight}%`,
                  border:
                    block.borders === false
                      ? undefined
                      : `1px solid ${colors.borderLight}`,
                  verticalAlign: "top",
                  overflowWrap: "anywhere",
                  wordBreak: "break-word",
                  whiteSpace: "pre-wrap",
                  textAlign:
                    align === "center"
                      ? "center"
                      : align === "right"
                        ? "right"
                        : "left",
                  backgroundColor: header
                    ? colors.accentLight
                    : block.style === "striped" && key % 2 === 0
                      ? colors.borderLight
                      : undefined,
                }}
              >
                <RichTextSpans
                  plaintext={cell.plaintext}
                  facets={cell.facets}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                />
              </Tag>
            );
          })}
        </tr>
      );
      const header = block.headerRow === true && block.rows[0];
      return (
        <table
          width="100%"
          style={{
            tableLayout: "fixed",
            borderCollapse: "collapse",
            margin: BLOCK_MARGIN,
            color: theme.primary,
            fontFamily: theme.bodyFont,
          }}
        >
          {header && <thead>{renderRow(header, -1, true)}</thead>}
          <tbody>
            {(header ? block.rows.slice(1) : block.rows).map((row, i) =>
              renderRow(row, i + Number(!!header)),
            )}
          </tbody>
        </table>
      );
    },
    "pub.leaflet.blocks.text": (block) => (
      <Paragraph
        style={{
          color: theme.primary,
          fontFamily: theme.bodyFont,
          fontSize: 16,
          lineHeight: 1.5,
          margin: BLOCK_MARGIN,
          textAlign: resolveTextAlignment(alignment),
        }}
      >
        {block.plaintext ? (
          <RichTextSpans
            plaintext={block.plaintext}
            facets={block.facets}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
          />
        ) : (
          " "
        )}
      </Paragraph>
    ),
    "pub.leaflet.blocks.header": (block) => {
      const level = Math.min(3, Math.max(1, Math.floor(block.level ?? 1))) as
        | 1
        | 2
        | 3;
      return (
        <ReactEmailHeading
          as={`h${level}`}
          style={{
            color: level === 3 ? colors.secondary : theme.primary,
            fontFamily: theme.headingFont,
            fontWeight: "bold",
            fontSize: HEADING_FONT_SIZE_PX[level],
            lineHeight: 1.25,
            margin: HEADING_MARGIN,
            textAlign: resolveTextAlignment(alignment),
          }}
        >
          <RichTextSpans
            plaintext={block.plaintext}
            facets={block.facets}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
          />
        </ReactEmailHeading>
      );
    },
    "pub.leaflet.blocks.blockquote": (block) => (
      <Section style={{ margin: BLOCK_MARGIN }}>
        <Row>
          <Column style={{ width: 2, backgroundColor: colors.border }} />
          <Column style={{ width: 8 }} />
          <Column>
            <Paragraph
              style={{
                color: theme.primary,
                fontFamily: theme.bodyFont,
                fontSize: 16,
                lineHeight: 1.5,
                margin: "2px 0",
                textAlign: resolveTextAlignment(alignment),
              }}
            >
              <RichTextSpans
                plaintext={block.plaintext}
                facets={block.facets}
                theme={theme}
                assetsBaseUrl={assetsBaseUrl}
              />
            </Paragraph>
          </Column>
        </Row>
      </Section>
    ),
    "pub.leaflet.blocks.code": (block) => (
      <CodeBlock
        code={block.plaintext}
        language={block.language}
        borderColor={colors.borderLight}
      />
    ),
    "pub.leaflet.blocks.image": (block) => {
      const src = blobRefToSrc(block.image.ref, did, assetsBaseUrl, {
        // The email body is ~600px wide, so the 1200 rung covers it at retina
        // density; the full-resolution blob would be pure wasted bytes.
        width: 1200,
        format: "email",
      });
      // Deliberately no numeric `width`/`height` HTML attributes: Outlook
      // honors those over CSS `max-width`, so a 1200px natural-size photo
      // would blow out our 28rem container. `max-width: <natural>px` keeps
      // smaller images from being upscaled.
      const naturalWidth = block.aspectRatio?.width;
      return (
        <ImageBlock
          src={src}
          alt={block.alt ?? ""}
          naturalWidth={naturalWidth}
          align={resolveBlockAlignment(alignment)}
        />
      );
    },
    "pub.leaflet.blocks.website": (block) => {
      const previewSrc = block.previewImage
        ? blobRefToSrc(block.previewImage.ref, did, assetsBaseUrl, {
            width: 360,
            format: "email",
          })
        : undefined;
      return (
        <LinkBlock
          url={block.src}
          title={block.title}
          description={block.description}
          previewSrc={previewSrc}
          theme={theme}
          colors={colors}
        />
      );
    },
    "pub.leaflet.blocks.button": (block) => (
      <ButtonBlock
        text={block.text}
        url={block.url}
        align={resolveBlockAlignment(alignment)}
        fullWidth={
          alignment === "lex:pub.leaflet.pages.linearDocument#textAlignJustify"
        }
        theme={theme}
      />
    ),
    "pub.leaflet.blocks.horizontalRule": () => (
      <Hr
        style={{
          border: "none",
          borderTop: `1px solid ${colors.borderLight}`,
          margin: "16px 0",
          width: "100%",
        }}
      />
    ),
    "pub.leaflet.blocks.unorderedList": (block) => (
      <List
        items={block.children}
        style="unordered"
        did={did}
        assetsBaseUrl={assetsBaseUrl}
        theme={theme}
        textAlign={resolveTextAlignment(alignment)}
      />
    ),
    "pub.leaflet.blocks.orderedList": (block) => (
      <List
        items={block.children}
        style="ordered"
        did={did}
        assetsBaseUrl={assetsBaseUrl}
        theme={theme}
        textAlign={resolveTextAlignment(alignment)}
      />
    ),
    "pub.leaflet.blocks.bskyPost": (block) => {
      const post = bskyPosts?.[block.postRef.uri];
      if (!post) {
        return (
          <BlockNotSupported theme={theme} colors={colors} postUrl={postUrl} />
        );
      }
      return (
        <BskyPostEmailBlock
          post={post}
          clientHost={block.clientHost}
          view={block.view}
          theme={theme}
          colors={colors}
          assetsBaseUrl={assetsBaseUrl}
        />
      );
    },
    "pub.leaflet.blocks.standardSitePost": (block) => {
      const post = standardSitePosts?.[block.uri];
      if (!post) {
        return (
          <BlockDataNotFound
            label="Post not found."
            theme={theme}
            colors={colors}
          />
        );
      }
      // default to "medium" to match the draft (StandardSitePostBlock),
      // since the publish step omits size when it hasn't been explicitly set
      const size =
        block.size === "large"
          ? "large"
          : block.size === "small"
            ? "small"
            : "medium";
      return (
        <StandardSitePostEmailBlock
          post={post}
          size={size}
          showPublicationTheme={block.showPublicationTheme !== false}
          currentPublicationUri={currentPublicationUri}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
      );
    },
    "pub.leaflet.blocks.imageGallery": (block) => (
      <ImageGalleryEmailBlock
        block={block}
        did={did}
        assetsBaseUrl={assetsBaseUrl}
        href={blockUrl ?? postUrl}
        theme={theme}
        colors={colors}
      />
    ),
    // The delimiter renders as nothing but must stay in the block array so
    // later blocks keep their record indices (and thus their #index anchors).
    "pub.leaflet.blocks.membersOnlyDelimiter": () => null,
    "pub.leaflet.blocks.standardSitePublication": (block) => {
      const publication = standardSitePublications?.[block.uri];
      if (!publication) {
        return (
          <BlockDataNotFound
            label="Publication not found."
            theme={theme}
            colors={colors}
            bordered
          />
        );
      }
      return (
        <StandardSitePublicationEmailBlock
          publication={publication}
          showPublicationTheme={block.showPublicationTheme !== false}
          theme={theme}
          assetsBaseUrl={assetsBaseUrl}
        />
      );
    },
    "pub.leaflet.blocks.iframe": notSupported,
    "pub.leaflet.blocks.html": notSupported,
    "pub.leaflet.blocks.math": notSupported,
    "pub.leaflet.blocks.page": (block) => {
      const page = pages?.find((p) => p.id === block.id);
      if (!page) return null;
      return (
        <PageLinkEmailBlock
          page={page}
          image={renderImages?.[`preview:${block.id}`]}
          compact={normalizePageLinkDisplay(block.display) === "compact"}
          href={postUrl && pageUrl(postUrl, block.id)}
          did={did}
          theme={theme}
          colors={colors}
          assetsBaseUrl={assetsBaseUrl}
        />
      );
    },
    "pub.leaflet.blocks.embeddedCanvas": (block) => {
      const page = pages?.find((p) => p.id === block.id);
      if (!PubLeafletPagesCanvas.isMain(page) || !page.width || !page.height)
        return null;
      return (
        <EmbeddedCanvasEmailBlock
          image={renderImages?.[`embed:${block.id}`]}
          blocks={page.blocks}
          size={{ width: page.width, height: page.height }}
          alt={block.alt}
          href={blockUrl ?? postUrl}
          did={did}
          theme={theme}
          colors={colors}
          assetsBaseUrl={assetsBaseUrl}
        />
      );
    },
    "pub.leaflet.blocks.poll": notSupported,
    "pub.leaflet.blocks.drawing": notSupported,
    "pub.leaflet.blocks.postsList": notSupported,
    "pub.leaflet.blocks.recommendedPubs": notSupported,
    "pub.leaflet.blocks.reply": (block) =>
      postUrl ? (
        <InteractionEmailBlock
          url={`${postUrl}#${interactionBlockAnchor("replies", block.key)}`}
          buttonText={block.buttonText || DEFAULT_REPLY_BUTTON_TEXT}
          prompt={block.promptText || DEFAULT_REPLY_PROMPT_TEXT}
          theme={theme}
          colors={colors}
        />
      ) : null,
    "pub.leaflet.blocks.questions": (block) =>
      postUrl ? (
        <InteractionEmailBlock
          url={`${postUrl}#${interactionBlockAnchor("questions", block.key)}`}
          buttonText={block.buttonText || DEFAULT_QUESTIONS_BUTTON_TEXT}
          inputPlaceholder="Ask the author a question…"
          theme={theme}
          colors={colors}
        />
      ) : null,
    "pub.leaflet.blocks.signup": notSupported,
    // The email has its own header; the block is nothing in the body.
    "pub.leaflet.blocks.postHeader": () => null,
  };
  return matchBlock(block, handlers, notSupported);
};

// Matches the published web renderer's notice when a referenced standard-site
// post/publication isn't in the database. On the web the publication notice
// keeps its bordered card wrapper while the post notice is bare text —
// `bordered` mirrors that.
const BlockDataNotFound = ({
  label,
  theme,
  colors,
  bordered,
}: {
  label: string;
  theme: EmailTheme;
  colors: ResolvedColors;
  bordered?: boolean;
}) => {
  const text = (
    <Paragraph
      style={{
        color: colors.tertiary,
        fontFamily: theme.bodyFont,
        fontSize: 14,
        fontStyle: "italic",
        lineHeight: 1.4,
        margin: bordered ? 0 : BLOCK_MARGIN,
      }}
    >
      {label}
    </Paragraph>
  );
  if (!bordered) return text;
  return (
    <Section
      style={{
        border: `1px solid ${colors.borderLight}`,
        borderRadius: 8,
        margin: BLOCK_MARGIN,
        padding: 16,
      }}
    >
      {text}
    </Section>
  );
};

// Helpers used by the confirm-email templates inside their <Tailwind>
// context. Layout (margin/font-size/line-height) is inline so they render
// without Tailwind too; color and font-family are left to the caller via
// className or a `style` override so Tailwind classes can win.
export const Text = (props: {
  children: React.ReactNode;
  noPadding?: boolean;
  small?: boolean;
  className?: string;
  style?: CSSProperties;
}) => {
  const fontSize = props.small ? 14 : 16;
  return (
    <Paragraph
      className={props.className}
      style={{
        fontSize,
        lineHeight: 1.5,
        margin: props.noPadding ? 0 : BLOCK_MARGIN,
        ...props.style,
      }}
    >
      {props.children}
    </Paragraph>
  );
};

export const Heading = (props: {
  children: React.ReactNode;
  noPadding?: boolean;
  as: "h1" | "h2" | "h3";
  className?: string;
  style?: CSSProperties;
}) => {
  const fontSize = props.as === "h1" ? 26 : props.as === "h2" ? 18 : 16;
  return (
    <ReactEmailHeading
      as={props.as}
      className={props.className}
      style={{
        fontWeight: "bold",
        fontSize,
        lineHeight: 1.25,
        margin: props.noPadding ? 0 : HEADING_MARGIN,
        ...props.style,
      }}
    >
      {props.children}
    </ReactEmailHeading>
  );
};

type ListItem =
  | PubLeafletBlocksUnorderedList.ListItem
  | PubLeafletBlocksOrderedList.ListItem;

const listItemContent = (
  item: ListItem,
): { plaintext: string; facets?: PubLeafletRichtextFacet.Main[] } => {
  const content = item.content;
  if (PubLeafletBlocksText.isMain(content))
    return { plaintext: content.plaintext, facets: content.facets };
  if (PubLeafletBlocksHeader.isMain(content))
    return { plaintext: content.plaintext, facets: content.facets };
  return { plaintext: "" };
};

const List = ({
  items,
  style,
  did,
  assetsBaseUrl,
  theme = defaultEmailTheme,
  textAlign,
}: {
  items: ListItem[];
  style: "ordered" | "unordered";
  did: string;
  assetsBaseUrl: string;
  theme?: EmailTheme;
  textAlign?: CSSProperties["textAlign"];
}) => {
  const Tag = style === "ordered" ? "ol" : "ul";
  return (
    <Section style={{ margin: BLOCK_MARGIN }}>
      <Tag
        style={{
          color: theme.primary,
          fontFamily: theme.bodyFont,
          fontSize: 16,
          lineHeight: 1.5,
          margin: 0,
          paddingLeft: 24,
          textAlign,
        }}
      >
        {items.map((item, i) => {
          const { plaintext, facets } = listItemContent(item);
          const nestedUnordered =
            item.children && style === "unordered"
              ? (item.children as PubLeafletBlocksUnorderedList.ListItem[])
              : (item as PubLeafletBlocksOrderedList.ListItem)
                  .unorderedListChildren?.children;
          const nestedOrdered =
            item.children && style === "ordered"
              ? (item.children as PubLeafletBlocksOrderedList.ListItem[])
              : (item as PubLeafletBlocksUnorderedList.ListItem)
                  .orderedListChildren?.children;
          return (
            <React.Fragment key={i}>
              <li style={{ margin: "2px 0", paddingLeft: 4 }}>
                {typeof item.checked === "boolean"
                  ? `${item.checked ? "☑ " : "☐ "}`
                  : null}
                <RichTextSpans
                  plaintext={plaintext}
                  facets={facets}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                />
              </li>
              {nestedUnordered && nestedUnordered.length > 0 ? (
                <List
                  items={nestedUnordered}
                  style="unordered"
                  did={did}
                  assetsBaseUrl={assetsBaseUrl}
                  theme={theme}
                />
              ) : null}
              {nestedOrdered && nestedOrdered.length > 0 ? (
                <List
                  items={nestedOrdered}
                  style="ordered"
                  did={did}
                  assetsBaseUrl={assetsBaseUrl}
                  theme={theme}
                />
              ) : null}
            </React.Fragment>
          );
        })}
      </Tag>
    </Section>
  );
};

const LinkBlock = ({
  url,
  title,
  description,
  previewSrc,
  theme = defaultEmailTheme,
  colors,
}: {
  url?: string;
  title?: string;
  description?: string;
  previewSrc?: string;
  theme?: EmailTheme;
  colors?: ResolvedColors;
} = {}) => {
  const c = colors ?? resolveColors(theme);
  const displayUrl = (() => {
    if (!url) return "www.example.com";
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  })();
  // Each column wraps its content in a single `display: block` <Link> so
  // the entire padded area — text column and image column — is clickable.
  // Two anchors instead of one outer anchor keeps the markup table-friendly
  // for Outlook (which dislikes <a> wrapping <table>).
  const cellLinkStyle: CSSProperties = {
    color: "inherit",
    display: "block",
    textDecoration: "none",
  };
  return (
    <Section style={{ margin: BLOCK_MARGIN, minWidth: "100%" }}>
      <Row
        style={{
          border: `1px solid ${theme.accentBackground}`,
          borderRadius: 8,
          minWidth: "100%",
        }}
      >
        <Column
          style={{
            verticalAlign: "top",
            // Long URL-like titles or domains have no break opportunities
            // and would otherwise force the column wider than the card.
            wordBreak: "break-word",
          }}
        >
          <Link href={url} style={{ ...cellLinkStyle, padding: "8px 12px" }}>
            <span
              style={{
                color: theme.primary,
                display: "block",
                fontFamily: theme.bodyFont,
                fontWeight: "bold",
                fontSize: 16,
                wordBreak: "break-word",
              }}
            >
              {title || displayUrl}
            </span>
            {description ? (
              <span
                style={{
                  color: c.secondary,
                  // 2-line clamp matches the editor's `line-clamp-2`.
                  // -webkit-line-clamp works in Apple Mail / iOS / Gmail;
                  // Outlook ignores it but max-height + overflow still
                  // truncates (just without an ellipsis).
                  display: "-webkit-box",
                  fontFamily: theme.bodyFont,
                  fontSize: 16,
                  lineHeight: 1.4,
                  marginTop: 4,
                  maxHeight: "2.8em",
                  overflow: "hidden",
                  WebkitBoxOrient: "vertical",
                  WebkitLineClamp: 2,
                  wordBreak: "break-word",
                }}
              >
                {description}
              </span>
            ) : null}
            <span
              style={{
                color: theme.accentBackground,
                display: "block",
                fontFamily: theme.bodyFont,
                fontSize: 14,
                fontStyle: "italic",
                lineHeight: 1.4,
                marginTop: 4,
                wordBreak: "break-word",
              }}
            >
              {displayUrl}
            </span>
          </Link>
        </Column>
        {previewSrc ? (
          <Column
            style={{
              verticalAlign: "top",
              width: 112,
            }}
          >
            <Link
              href={url}
              style={{ ...cellLinkStyle, padding: "8px 8px 8px 0" }}
            >
              <Img
                src={previewSrc}
                alt=""
                style={{
                  borderRadius: 4,
                  display: "block",
                  height: 88,
                  objectFit: "cover",
                  width: "100%",
                }}
              />
            </Link>
          </Column>
        ) : null}
      </Row>
    </Section>
  );
};

// Mirrors PublishedPageLinkBlock: a page-colored card the whole of which
// links to the sub-page. Doc pages show the first three text/heading lines
// beside a rotated mini-page thumbnail; canvas pages show the canvas scaled
// down. The card clips at the web's fixed heights so the thumbnail pokes up
// from the bottom edge the same way.
const PAGE_LINK_PREVIEW_LINES = 3;
const PAGE_LINK_DOC_HEIGHT = 104;
const PAGE_LINK_CANVAS_HEIGHT = 200;
const PAGE_LINK_THUMB_WIDTH = 120;
const CANVAS_WIDTH = 1272;
// Web thumbnails render the page at full width scaled by transform; email
// re-renders the blocks at scaled sizes instead, so `transform`-less clients
// (Gmail, Outlook) still get a thumbnail — only the 4° tilt is lost there.
const PageLinkEmailBlock = ({
  page,
  image,
  compact,
  href,
  did,
  theme,
  colors,
  assetsBaseUrl,
}: {
  page: PostEmailPage;
  image?: EmailRenderImage;
  compact?: boolean;
  href?: string;
  did: string;
  theme: EmailTheme;
  colors: ResolvedColors;
  assetsBaseUrl: string;
}) => {
  const isCanvas = PubLeafletPagesCanvas.isMain(page);
  const cellLinkStyle: CSSProperties = {
    color: "inherit",
    display: "block",
    textDecoration: "none",
  };
  const cardStyle: CSSProperties = {
    backgroundColor: theme.pageBackground,
    border: `1px solid ${colors.borderLight}`,
    borderRadius: 8,
    boxShadow: "0 1px 2px 0 rgba(0, 0, 0, 0.05)",
    overflow: "hidden",
    width: "100%",
  };
  if (compact)
    return (
      <Section style={{ margin: BLOCK_MARGIN, minWidth: "100%" }}>
        <div style={cardStyle}>
          <Row style={{ minWidth: "100%" }}>
            <Column
              style={{ verticalAlign: "middle", wordBreak: "break-word" }}
            >
              <Link
                href={href}
                style={{ ...cellLinkStyle, padding: "8px 0 8px 12px" }}
              >
                <DocLinkLines
                  blocks={page.blocks}
                  isCanvas={isCanvas}
                  limit={1}
                  fallback={
                    <span
                      style={{
                        color: colors.tertiary,
                        display: "block",
                        fontFamily: theme.bodyFont,
                        fontSize: 14,
                        fontStyle: "italic",
                        lineHeight: "20px",
                      }}
                    >
                      Untitled
                    </span>
                  }
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                />
              </Link>
            </Column>
            <Column style={{ verticalAlign: "middle", width: 16 + 8 + 8 }}>
              <Link
                href={href}
                style={{ ...cellLinkStyle, padding: "8px 8px 8px 8px" }}
              >
                <Img
                  width={16}
                  height={16}
                  src={makeEmailIconUrl(
                    assetsBaseUrl,
                    "arrowRight",
                    colors.tertiary,
                  )}
                  alt="Open page"
                  style={{ display: "block" }}
                />
              </Link>
            </Column>
          </Row>
        </div>
      </Section>
    );
  return (
    <Section style={{ margin: BLOCK_MARGIN, minWidth: "100%" }}>
      <div
        style={{
          ...cardStyle,
          height: image
            ? undefined
            : isCanvas
              ? PAGE_LINK_CANVAS_HEIGHT
              : PAGE_LINK_DOC_HEIGHT,
        }}
      >
        {isCanvas && image ? (
          <Link href={href} style={cellLinkStyle}>
            <RenderedImage image={image} alt="Canvas page preview" />
          </Link>
        ) : isCanvas ? (
          <Link href={href} style={{ ...cellLinkStyle, height: "100%" }}>
            <CanvasThumbnail
              blocks={page.blocks}
              did={did}
              theme={theme}
              colors={colors}
              assetsBaseUrl={assetsBaseUrl}
            />
          </Link>
        ) : (
          <Row style={{ minWidth: "100%" }}>
            <Column style={{ verticalAlign: "top", wordBreak: "break-word" }}>
              <Link
                href={href}
                style={{
                  ...cellLinkStyle,
                  height: PAGE_LINK_DOC_HEIGHT,
                  padding: "8px 0 0 12px",
                }}
              >
                <DocLinkLines
                  blocks={page.blocks}
                  theme={theme}
                  assetsBaseUrl={assetsBaseUrl}
                />
              </Link>
            </Column>
            <Column
              style={{
                verticalAlign: "top",
                width: PAGE_LINK_THUMB_WIDTH + 24,
              }}
            >
              <Link
                href={href}
                style={{ ...cellLinkStyle, height: PAGE_LINK_DOC_HEIGHT }}
              >
                <DocThumbnail
                  blocks={page.blocks}
                  did={did}
                  theme={theme}
                  colors={colors}
                  assetsBaseUrl={assetsBaseUrl}
                />
              </Link>
            </Column>
          </Row>
        )}
      </div>
    </Section>
  );
};

// The lines sit inside the card's anchor, so link/mention facets must not
// render their own <a>: the HTML parser closes the outer anchor at a nested
// one and everything after it lands outside the card.
const stripLinkFeatures = (facets?: PubLeafletRichtextFacet.Main[]) =>
  facets?.map((f) => ({
    ...f,
    features: f.features.filter(
      (feat) =>
        !PubLeafletRichtextFacet.isLink(feat) &&
        !PubLeafletRichtextFacet.isDidMention(feat) &&
        !PubLeafletRichtextFacet.isAtMention(feat),
    ),
  }));

const DocLinkLines = ({
  blocks,
  isCanvas,
  limit = PAGE_LINK_PREVIEW_LINES,
  fallback,
  theme,
  assetsBaseUrl,
}: {
  blocks: PubLeafletPagesLinearDocument.Block[] | PubLeafletPagesCanvas.Block[];
  isCanvas?: boolean;
  limit?: number;
  fallback?: React.ReactNode;
  theme: EmailTheme;
  assetsBaseUrl: string;
}) => {
  const lines = pageRecordTextBlocks(blocks, { isCanvas, limit });
  if (lines.length === 0) return fallback ?? null;
  return (
    <>
      {lines.map((line, i) => (
        <span
          key={i}
          style={{
            color: theme.primary,
            display: "block",
            fontFamily: theme.bodyFont,
            fontSize: 14,
            fontWeight: PubLeafletBlocksHeader.isMain(line) ? "bold" : "normal",
            lineHeight: "20px",
            whiteSpace: "pre-wrap",
          }}
        >
          <RichTextSpans
            plaintext={line.plaintext}
            facets={stripLinkFeatures(line.facets)}
            theme={theme}
            assetsBaseUrl={assetsBaseUrl}
          />
        </span>
      ))}
    </>
  );
};

// The web thumbnail is the page at `pageWidth` scaled to 120px, with the
// published page's own padding (px-4 pt-3).
const DocThumbnail = ({
  blocks,
  did,
  theme,
  colors,
  assetsBaseUrl,
}: {
  blocks: PubLeafletPagesLinearDocument.Block[];
  did: string;
  theme: EmailTheme;
  colors: ResolvedColors;
  assetsBaseUrl: string;
}) => {
  const scale = PAGE_LINK_THUMB_WIDTH / theme.pageWidth;
  return (
    <div
      style={{
        backgroundColor: theme.pageBackground,
        border: `1px solid ${colors.borderLight}`,
        borderRadius: 6,
        boxSizing: "border-box",
        height: PAGE_LINK_DOC_HEIGHT,
        margin: "12px 12px 0",
        overflow: "hidden",
        padding: `${12 * scale}px ${16 * scale}px 0`,
        transform: "rotate(4deg)",
        transformOrigin: "center",
        width: PAGE_LINK_THUMB_WIDTH,
      }}
    >
      {blocks.slice(0, 20).map((b, i) => (
        <MiniBlock
          key={i}
          block={b.block}
          scale={scale}
          did={did}
          theme={theme}
          colors={colors}
          assetsBaseUrl={assetsBaseUrl}
        />
      ))}
    </div>
  );
};

// Web: the 1272px canvas scaled to fit the card width, blocks placed at their
// canvas coordinates. Positioning is absolute like the web; clients without
// `position` support stack the blocks in reading order instead (they're
// sorted top-to-bottom, left-to-right for that reason).
const CanvasThumbnail = ({
  blocks,
  size,
  did,
  theme,
  colors,
  assetsBaseUrl,
}: {
  blocks: PubLeafletPagesCanvas.Block[];
  // An embedded canvas: its whole fixed-size canvas fit to the card width.
  size?: { width: number; height: number };
  did: string;
  theme: EmailTheme;
  colors: ResolvedColors;
  assetsBaseUrl: string;
}) => {
  const cardWidth = theme.pageWidth - CARD_HORIZONTAL_PADDING;
  const scale = size
    ? (cardWidth - 2) / size.width
    : (cardWidth - 36) / CANVAS_WIDTH;
  const sorted = [...blocks].sort(canvasBlockOrder);
  return (
    <div
      style={{
        height: size
          ? Math.round(size.height * scale)
          : PAGE_LINK_CANVAS_HEIGHT,
        overflow: "hidden",
        position: "relative",
        width: "100%",
      }}
    >
      {sorted.map((canvasBlock, i) => (
        <div
          key={i}
          style={{
            boxSizing: "border-box",
            left: canvasBlock.x * scale,
            padding: 12 * scale,
            position: "absolute",
            top: canvasBlock.y * scale,
            transform: canvasBlock.rotation
              ? `rotate(${canvasBlock.rotation}deg)`
              : undefined,
            width: canvasBlock.width * scale,
          }}
        >
          {canvasBlockBlocks(canvasBlock, i).map((b, j) => (
            <MiniBlock
              key={j}
              block={b.block.block}
              scale={scale}
              did={did}
              theme={theme}
              colors={colors}
              assetsBaseUrl={assetsBaseUrl}
            />
          ))}
        </div>
      ))}
    </div>
  );
};

// The editor and web show an embedded canvas whole, scaled to the body width; here
// its blocks are re-rendered at that scale, like a canvas page link.
const EmbeddedCanvasEmailBlock = ({
  image,
  blocks,
  size,
  alt,
  href,
  did,
  theme,
  colors,
  assetsBaseUrl,
}: {
  image?: EmailRenderImage;
  blocks: PubLeafletPagesCanvas.Block[];
  size: { width: number; height: number };
  alt?: string;
  href?: string;
  did: string;
  theme: EmailTheme;
  colors: ResolvedColors;
  assetsBaseUrl: string;
}) => (
  <Section style={{ margin: BLOCK_MARGIN, minWidth: "100%" }}>
    <div
      style={{
        backgroundColor: theme.pageBackground,
        border: `1px solid ${colors.borderLight}`,
        borderRadius: 8,
        overflow: "hidden",
        width: "100%",
      }}
    >
      <Link
        href={href}
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        title={alt || undefined}
        style={{ color: "inherit", display: "block", textDecoration: "none" }}
      >
        {image ? (
          <RenderedImage image={image} alt={alt || "Canvas"} />
        ) : (
          <CanvasThumbnail
            blocks={blocks}
            size={size}
            did={did}
            theme={theme}
            colors={colors}
            assetsBaseUrl={assetsBaseUrl}
          />
        )}
      </Link>
    </div>
  </Section>
);

const RenderedImage = ({
  image,
  alt,
}: {
  image: EmailRenderImage;
  alt: string;
}) => (
  <Img
    src={image.src}
    alt={alt}
    style={{ display: "block", height: "auto", width: "100%" }}
  />
);

// A canvas post's body: the canvas as one image, with buttons out to the
// post above and below it, since an image is all of the canvas email can show.
const CanvasPostBody = ({
  image,
  postUrl,
  postTitle,
  theme,
}: {
  image?: EmailRenderImage;
  postUrl?: string;
  postTitle: string;
  theme: EmailTheme;
}) => {
  const button = postUrl ? (
    <ButtonBlock text="See full post" url={postUrl} theme={theme} />
  ) : null;
  // An email-only post has no page to link to, so it needs something in
  // place of the canvas.
  if (!image) return button ?? <BlockNotSupported theme={theme} />;
  return (
    <>
      {button}
      <Section style={{ margin: BLOCK_MARGIN, minWidth: "100%" }}>
        <Link href={postUrl} style={{ display: "block" }}>
          <RenderedImage image={image} alt={postTitle} />
        </Link>
      </Section>
      {button}
    </>
  );
};

// A block at thumbnail scale: the email's own block metrics (font sizes,
// margins) multiplied down, so the thumbnail is a miniature of the email
// body the way the web thumbnail is a miniature of the page. Blocks with no
// cheap miniature (embeds, polls, code) are skipped.
const MiniBlock = ({
  block,
  scale,
  did,
  theme,
  colors,
  assetsBaseUrl,
}: {
  block: PubLeafletPagesLinearDocument.Block["block"];
  scale: number;
  did: string;
  theme: EmailTheme;
  colors: ResolvedColors;
  assetsBaseUrl: string;
}) => {
  const margin = `${BLOCK_MARGIN_TOP * scale}px 0 ${BLOCK_MARGIN_BOTTOM * scale}px`;
  const text = (
    plaintext: string,
    opts: { bold?: boolean; size?: number; italic?: boolean } = {},
  ) => (
    <div
      style={{
        color: theme.primary,
        fontFamily: theme.bodyFont,
        fontSize: (opts.size ?? 16) * scale,
        fontStyle: opts.italic ? "italic" : undefined,
        fontWeight: opts.bold ? "bold" : "normal",
        lineHeight: opts.size ? 1.25 : 1.5,
        margin: opts.size ? `${BLOCK_MARGIN_TOP * scale}px 0 0` : margin,
        overflow: "hidden",
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
      }}
    >
      {plaintext}
    </div>
  );
  const listText = (items: ListItem[], depth = 0): React.ReactNode =>
    items.map((item, i) => (
      <Fragment key={i}>
        <div
          style={{
            color: theme.primary,
            fontFamily: theme.bodyFont,
            fontSize: 16 * scale,
            lineHeight: 1.5,
            paddingLeft: 24 * scale * (depth + 1),
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {"• "}
          {listItemContent(item).plaintext}
        </div>
        {item.children?.length ? listText(item.children, depth + 1) : null}
      </Fragment>
    ));
  const handlers: BlockHandlers<React.ReactNode> = {
    "pub.leaflet.blocks.text": (b) => text(b.plaintext),
    "pub.leaflet.blocks.table": (b) =>
      text(
        b.rows
          .map((row) => row.cells.map((cell) => cell.plaintext).join(" | "))
          .join("\n"),
      ),
    "pub.leaflet.blocks.header": (b) => {
      const level = (b.level ?? 1) as 1 | 2 | 3;
      return text(b.plaintext, {
        bold: true,
        size: HEADING_FONT_SIZE_PX[level] ?? HEADING_FONT_SIZE_PX[1],
      });
    },
    "pub.leaflet.blocks.blockquote": (b) => (
      <div
        style={{
          borderLeft: `${2 * scale}px solid ${colors.border}`,
          margin,
          paddingLeft: 12 * scale,
        }}
      >
        {text(b.plaintext, { italic: true })}
      </div>
    ),
    "pub.leaflet.blocks.unorderedList": (b) => (
      <div style={{ margin }}>{listText(b.children)}</div>
    ),
    "pub.leaflet.blocks.orderedList": (b) => (
      <div style={{ margin }}>{listText(b.children)}</div>
    ),
    "pub.leaflet.blocks.image": (b) => (
      <Img
        src={blobRefToSrc(b.image.ref, did, assetsBaseUrl, {
          width: 360,
          format: "email",
        })}
        alt=""
        style={{
          display: "block",
          height: "auto",
          margin,
          maxWidth: b.aspectRatio?.width
            ? `${b.aspectRatio.width * scale}px`
            : "100%",
          width: "100%",
        }}
      />
    ),
    "pub.leaflet.blocks.horizontalRule": () => (
      <div
        style={{
          borderTop: `1px solid ${colors.border}`,
          margin: `${16 * scale}px 0`,
        }}
      />
    ),
    "pub.leaflet.blocks.website": (b) => text(b.title || b.src, { bold: true }),
    "pub.leaflet.blocks.button": (b) => (
      <div
        style={{
          backgroundColor: theme.accentBackground,
          borderRadius: 6 * scale,
          color: theme.accentText,
          display: "inline-block",
          fontFamily: theme.bodyFont,
          fontSize: 16 * scale,
          fontWeight: "bold",
          lineHeight: 1.5,
          margin,
          padding: `${4 * scale}px ${8 * scale}px`,
        }}
      >
        {b.text}
      </div>
    ),
    "pub.leaflet.blocks.code": () => null,
    "pub.leaflet.blocks.math": () => null,
    "pub.leaflet.blocks.iframe": () => null,
    "pub.leaflet.blocks.html": () => null,
    "pub.leaflet.blocks.page": () => null,
    "pub.leaflet.blocks.embeddedCanvas": () => null,
    "pub.leaflet.blocks.poll": () => null,
    "pub.leaflet.blocks.drawing": () => null,
    "pub.leaflet.blocks.postsList": () => null,
    "pub.leaflet.blocks.recommendedPubs": () => null,
    "pub.leaflet.blocks.reply": () => null,
    "pub.leaflet.blocks.questions": () => null,
    "pub.leaflet.blocks.signup": () => null,
    "pub.leaflet.blocks.postHeader": () => null,
    "pub.leaflet.blocks.bskyPost": () => null,
    "pub.leaflet.blocks.standardSitePost": () => null,
    "pub.leaflet.blocks.standardSitePublication": () => null,
    "pub.leaflet.blocks.imageGallery": () => null,
    "pub.leaflet.blocks.membersOnlyDelimiter": () => null,
  };
  return matchBlock(block, handlers, () => null);
};

const ImageBlock = ({
  src,
  alt,
  naturalWidth,
  align = "center",
}: {
  src: string;
  alt?: string;
  naturalWidth?: number;
  align?: "left" | "center" | "right";
}) => {
  // For images smaller than the column, `margin-left/right: auto` shifts
  // the block within the available space. For images that already fill
  // the column (large naturals or no natural width), the auto margins
  // collapse and alignment has no visible effect — which matches the
  // web, where a column-wide image can't be "right aligned" either.
  const margin =
    align === "left"
      ? `${BLOCK_MARGIN_TOP}px auto ${BLOCK_MARGIN_BOTTOM}px 0`
      : align === "right"
        ? `${BLOCK_MARGIN_TOP}px 0 ${BLOCK_MARGIN_BOTTOM}px auto`
        : IMAGE_MARGIN;
  return (
    <Img
      src={src}
      alt={alt ?? ""}
      style={{
        display: "block",
        height: "auto",
        margin,
        maxWidth: naturalWidth ? `${naturalWidth}px` : "100%",
        width: "100%",
      }}
    />
  );
};

// Defaults mirror components/Blocks/ImageGalleryBlock/shared.ts. Not imported
// from there because that module pulls the replicache client into the email
// render.
const GALLERY_DEFAULT_GAP = 8;
const GALLERY_DEFAULT_MAX_WIDTH = 300;
// Horizontal card padding (24px per side) — what's left of theme.pageWidth for
// block content. Mobile clients tighten the padding via the media query, which
// only makes cells slightly wider than assumed.
const CARD_HORIZONTAL_PADDING = 48;

const ImageGalleryEmailBlock = ({
  block,
  did,
  assetsBaseUrl,
  href,
  theme,
  colors,
}: {
  block: PubLeafletBlocksImageGallery.Main;
  did: string;
  assetsBaseUrl: string;
  href?: string;
  theme: EmailTheme;
  colors: ResolvedColors;
}) => {
  const images = block.images ?? [];
  if (images.length === 0) return null;
  const gap = block.gap ?? GALLERY_DEFAULT_GAP;
  const contentWidth = theme.pageWidth - CARD_HORIZONTAL_PADDING;
  const srcFor = (image: PubLeafletBlocksImageGallery.Image, width: number) =>
    blobRefToSrc(image.image.ref, did, assetsBaseUrl, {
      width,
      format: "email",
    });

  if (block.format === "carousel") {
    // Email can't page through a carousel, so show the first slide and a
    // "+N more" indicator; both link to the block on the post page.
    const first = images[0];
    const more = images.length - 1;
    return (
      <Section style={{ margin: BLOCK_MARGIN }}>
        <Link href={href} style={{ display: "block" }}>
          <Img
            src={srcFor(first, 1200)}
            alt={first.alt ?? ""}
            style={{
              display: "block",
              height: "auto",
              margin: "0 auto",
              maxWidth: `${first.aspectRatio.width}px`,
              width: "100%",
            }}
          />
        </Link>
        {more > 0 ? (
          <table
            role="presentation"
            align="center"
            cellPadding={0}
            cellSpacing={0}
            border={0}
            style={{ borderCollapse: "separate", margin: "8px auto 0" }}
          >
            <tbody>
              <tr>
                <td
                  align="center"
                  style={{
                    border: `1px solid ${colors.border}`,
                    borderRadius: 999,
                    padding: "4px 12px",
                  }}
                >
                  <Link
                    href={href}
                    style={{
                      color: theme.accentBackground,
                      display: "block",
                      fontFamily: theme.bodyFont,
                      fontSize: 14,
                      fontWeight: "bold",
                      lineHeight: "18px",
                      textDecoration: "none",
                    }}
                  >
                    +{more} more image{more === 1 ? "" : "s"}
                  </Link>
                </td>
              </tr>
            </tbody>
          </table>
        ) : null}
      </Section>
    );
  }

  if (block.format === "strip") {
    return (
      <Section style={{ margin: BLOCK_MARGIN }}>
        {images.map((image, i) => (
          <Link key={i} href={href} style={{ display: "block" }}>
            <Img
              src={srcFor(image, 1200)}
              alt={image.alt ?? ""}
              style={{
                display: "block",
                height: "auto",
                margin: i === 0 ? "0 auto" : `${gap}px auto 0`,
                maxWidth: `${image.aspectRatio.width}px`,
                width: "100%",
              }}
            />
          </Link>
        ))}
      </Section>
    );
  }

  // Masonry, and grid (the default format). Each row is "justified": every
  // cell's width share is proportional to its image's aspect ratio, so all
  // images in a row render at the same height uncropped — the same layout as
  // the web masonry. The web grid instead cover-crops each row's cells to the
  // tallest image, which needs object-fit — unreliable in mail clients — so
  // email grid falls back to masonry. Column count mirrors the web's math with
  // the email's fixed content width standing in for the measured container.
  const maxWidth = block.maxWidth ?? GALLERY_DEFAULT_MAX_WIDTH;
  const columns = Math.max(
    1,
    Math.min(
      Math.ceil((contentWidth - 1 + gap) / (maxWidth + gap)),
      images.length,
    ),
  );
  // When fewer images than columns would fit, cap the grid's width so each
  // image stays near maxWidth rather than stretching — same as the web
  // renderer. Outlook ignores max-width and renders full-width, the card's
  // own tradeoff.
  const gridWidth = Math.min(
    contentWidth,
    columns * maxWidth + (columns - 1) * gap,
  );
  const aspect = (image: PubLeafletBlocksImageGallery.Image) =>
    image.aspectRatio.width / image.aspectRatio.height;
  const avgAspect =
    images.reduce((sum, i) => sum + aspect(i), 0) / images.length;
  const rows: PubLeafletBlocksImageGallery.Image[][] = [];
  for (let i = 0; i < images.length; i += columns) {
    rows.push(images.slice(i, i + columns));
  }
  const gapPct = (gap / gridWidth) * 100;
  const imageAreaPct = 100 - gapPct * (columns - 1);
  return (
    <Section style={{ margin: BLOCK_MARGIN }}>
      {rows.map((row, ri) => {
        // A short last row keeps roughly the height of a full one: the
        // missing slots are budgeted at the gallery's average aspect ratio
        // and left as an empty filler cell.
        const missing = columns - row.length;
        const totalAspect =
          row.reduce((sum, i) => sum + aspect(i), 0) + avgAspect * missing;
        return (
          <table
            key={ri}
            role="presentation"
            align="center"
            width="100%"
            cellPadding={0}
            cellSpacing={0}
            border={0}
            style={{
              borderCollapse: "collapse",
              margin: `${ri > 0 ? gap : 0}px auto 0`,
              maxWidth: gridWidth,
              tableLayout: "fixed",
              width: "100%",
            }}
          >
            <tbody>
              <tr>
                {row.map((image, ci) => {
                  const pct = (aspect(image) / totalAspect) * imageAreaPct;
                  return (
                    <React.Fragment key={ci}>
                      {ci > 0 ? (
                        <td style={{ width: `${gapPct.toFixed(2)}%` }} />
                      ) : null}
                      <td
                        style={{
                          width: `${pct.toFixed(2)}%`,
                          verticalAlign: "top",
                        }}
                      >
                        <Link href={href} style={{ display: "block" }}>
                          <Img
                            // 2x the rendered width covers retina density.
                            src={srcFor(
                              image,
                              Math.round((pct / 100) * gridWidth) * 2,
                            )}
                            alt={image.alt ?? ""}
                            style={{
                              display: "block",
                              height: "auto",
                              width: "100%",
                            }}
                          />
                        </Link>
                      </td>
                    </React.Fragment>
                  );
                })}
                {missing > 0 ? <td /> : null}
              </tr>
            </tbody>
          </table>
        );
      })}
    </Section>
  );
};

// The questions and reply blocks: the web block's bordered box, with the
// reply prompt (centered over the button, as on the web) or a stand-in for
// the question box (button under it on the right). Everything links to the
// block on the post, where the reader acts.
const InteractionEmailBlock = ({
  url,
  buttonText,
  prompt,
  inputPlaceholder,
  theme,
  colors,
}: {
  url: string;
  buttonText: string;
  prompt?: string;
  inputPlaceholder?: string;
  theme: EmailTheme;
  colors: ResolvedColors;
}) => (
  <Section
    style={{
      border: `1px solid ${colors.border}`,
      borderCollapse: "separate",
      borderRadius: 8,
      margin: BLOCK_MARGIN,
      padding: 12,
    }}
  >
    {prompt ? (
      <Paragraph
        style={{
          color: theme.primary,
          fontFamily: theme.bodyFont,
          fontSize: 18,
          fontWeight: "bold",
          lineHeight: 1.3,
          margin: "4px 0 0",
          textAlign: "center",
        }}
      >
        {prompt}
      </Paragraph>
    ) : null}
    {inputPlaceholder ? (
      <Link
        href={url}
        style={{
          border: `1px solid ${colors.border}`,
          borderRadius: 6,
          color: colors.tertiary,
          display: "block",
          fontFamily: theme.bodyFont,
          fontSize: 16,
          fontStyle: "italic",
          lineHeight: 1.5,
          minHeight: 64,
          padding: "6px 8px",
          textDecoration: "none",
        }}
      >
        {inputPlaceholder}
      </Link>
    ) : null}
    <ButtonBlock
      text={buttonText}
      url={url}
      align={prompt ? "center" : "right"}
      theme={theme}
      margin={prompt ? "8px 0 0" : "4px 0 0"}
    />
  </Section>
);

const ButtonBlock = ({
  text,
  url,
  align = "center",
  fullWidth = false,
  theme = defaultEmailTheme,
  margin = BLOCK_MARGIN,
}: {
  text: string;
  url: string;
  align?: "left" | "center" | "right";
  fullWidth?: boolean;
  theme?: EmailTheme;
  margin?: string;
}) => {
  // Bulletproof button: table-based so Outlook (which ignores padding on
  // <a>) renders a real clickable button. The `<td>` carries the bgcolor
  // attribute and padding; the `<a>` is `display: block` so the entire
  // padded area is clickable. Alignment via the table's `align` HTML
  // attribute — Gmail won't reliably cascade `text-align` from a wrapping
  // <Section>, so we anchor on the table itself.
  return (
    <Section style={{ margin, minWidth: "100%" }}>
      <table
        role="presentation"
        align={align}
        cellPadding={0}
        cellSpacing={0}
        border={0}
        width={fullWidth ? "100%" : undefined}
        style={{ borderCollapse: "separate" }}
      >
        <tbody>
          <tr>
            <td
              align="center"
              {...bgcolorAttr(theme.accentBackground)}
              style={{
                backgroundColor: theme.accentBackground,
                borderRadius: 6,
                padding: "10px 20px",
              }}
            >
              <Link
                href={url}
                style={{
                  color: theme.accentText,
                  display: "block",
                  fontFamily: theme.bodyFont,
                  fontSize: 16,
                  fontWeight: "bold",
                  lineHeight: "20px",
                  textDecoration: "none",
                }}
              >
                {text}
              </Link>
            </td>
          </tr>
        </tbody>
      </table>
    </Section>
  );
};

const CodeBlock = ({
  code,
  language,
  borderColor,
}: {
  code?: string;
  language?: string;
  borderColor?: string;
} = {}) => {
  return (
    <ReactEmailCodeBlock
      style={{
        border: `1px solid ${borderColor ?? "rgba(0, 0, 0, 0.1)"}`,
        borderRadius: 4,
        boxSizing: "border-box",
        margin: BLOCK_MARGIN,
        maxWidth: "100%",
        // <pre> defaults to `white-space: pre`, so long lines blow past the
        // card on mobile. Wrap, and break long tokens (URLs, identifiers)
        // when nothing else fits.
        overflow: "hidden",
        padding: 8,
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
      }}
      code={code ?? ""}
      theme={dracula}
      language={(language as PrismLanguage) || "text"}
    />
  );
};

const BlockNotSupported = ({
  theme = defaultEmailTheme,
  colors,
  postUrl,
}: {
  theme?: EmailTheme;
  colors?: ResolvedColors;
  postUrl?: string;
} = {}) => {
  const c = colors ?? resolveColors(theme);
  return (
    <Section
      style={{
        backgroundColor: c.borderLight,
        borderRadius: 4,
        margin: BLOCK_MARGIN,
        padding: "16px 12px",
      }}
    >
      <Paragraph
        style={{
          color: c.tertiary,
          fontFamily: theme.bodyFont,
          fontSize: 14,
          fontStyle: "italic",
          lineHeight: 1.4,
          margin: 0,
          textAlign: "center",
        }}
      >
        This media isn't supported in email...
      </Paragraph>
      {postUrl ? (
        <Paragraph
          style={{
            fontSize: 14,
            lineHeight: 1.4,
            margin: "4px 0 0",
            textAlign: "center",
          }}
        >
          <Link
            href={postUrl}
            style={{
              color: theme.accentBackground,
              fontWeight: "bold",
              textDecoration: "none",
            }}
          >
            See full post
          </Link>
        </Paragraph>
      ) : null}
    </Section>
  );
};

const WiderReleaseNote = ({
  upgradeUrl,
  theme = defaultEmailTheme,
  colors,
}: {
  upgradeUrl: string;
  theme?: EmailTheme;
  colors?: ResolvedColors;
}) => {
  const c = colors ?? resolveColors(theme);
  return (
    <Section
      {...bgcolorAttr(c.bgLight)}
      style={{
        backgroundColor: c.bgLight,
        border: `1px solid ${c.borderLight}`,
        borderRadius: 4,
        margin: "0 0 16px",
        padding: "10px 12px",
      }}
    >
      <Paragraph
        style={{
          color: c.secondary,
          fontFamily: theme.bodyFont,
          fontSize: 14,
          lineHeight: 1.4,
          margin: 0,
        }}
      >
        <strong style={{ color: theme.primary }}>
          This post was released from Early Access.
        </strong>
        <br />
        Get early access to future posts.{" "}
        <Link
          href={upgradeUrl}
          style={{
            color: theme.accentBackground,
            fontWeight: "bold",
            textDecoration: "underline",
          }}
        >
          Upgrade your Membership!
        </Link>
      </Paragraph>
    </Section>
  );
};

// Paywall box for non-member recipients of a gated post, mirroring the site's
// MembersOnlyPaywall. Rendered after the truncated blocks.
const MembersUpsell = ({
  publicationName,
  joinUrl,
  startingPrice,
  theme = defaultEmailTheme,
  colors,
}: {
  publicationName: string;
  joinUrl: string;
  startingPrice?: string | null;
  theme?: EmailTheme;
  colors?: ResolvedColors;
}) => {
  const c = colors ?? resolveColors(theme);
  return (
    <Section
      style={{
        border: `1px solid ${c.border}`,
        borderRadius: 4,
        margin: BLOCK_MARGIN,
        padding: "20px 12px",
      }}
    >
      <Paragraph
        style={{
          color: theme.primary,
          fontFamily: theme.bodyFont,
          fontSize: 16,
          fontWeight: "bold",
          lineHeight: 1.4,
          margin: 0,
          textAlign: "center",
        }}
      >
        This post is for members
      </Paragraph>
      <Paragraph
        style={{
          color: c.secondary,
          fontFamily: theme.bodyFont,
          fontSize: 14,
          lineHeight: 1.4,
          margin: "4px 0 12px",
          textAlign: "center",
        }}
      >
        Subscribe to see the full content — become a member of {publicationName}
        {startingPrice ? ` starting at ${startingPrice}` : ""}.
      </Paragraph>
      {/* Bulletproof centered button — same table pattern as ButtonBlock. */}
      <table
        role="presentation"
        align="center"
        cellPadding={0}
        cellSpacing={0}
        border={0}
        style={{ borderCollapse: "separate", margin: "0 auto" }}
      >
        <tbody>
          <tr>
            <td
              align="center"
              {...bgcolorAttr(theme.accentBackground)}
              style={{
                backgroundColor: theme.accentBackground,
                borderRadius: 6,
                padding: "10px 20px",
              }}
            >
              <Link
                href={joinUrl}
                style={{
                  color: theme.accentText,
                  display: "block",
                  fontFamily: theme.bodyFont,
                  fontSize: 16,
                  fontWeight: "bold",
                  lineHeight: "20px",
                  textDecoration: "none",
                }}
              >
                Become a member
              </Link>
            </td>
          </tr>
        </tbody>
      </table>
    </Section>
  );
};

type Facet = PubLeafletRichtextFacet.Main;
type FacetFeatures = Exclude<Facet["features"], { $type: string }>;

type RichTextSegment = { text: string; features?: FacetFeatures };

function* segments(
  plaintext: string,
  facets: Facet[] | undefined,
): Generator<RichTextSegment, void, void> {
  const text = new UnicodeString(plaintext);
  const sorted = (facets ?? [])
    .filter((f) => f.index.byteStart <= f.index.byteEnd)
    .sort((a, b) => a.index.byteStart - b.index.byteStart);
  if (!sorted.length) {
    yield { text: text.utf16 };
    return;
  }
  let textCursor = 0;
  let facetCursor = 0;
  do {
    const f = sorted[facetCursor];
    if (textCursor < f.index.byteStart) {
      yield { text: text.slice(textCursor, f.index.byteStart) };
    } else if (textCursor > f.index.byteStart) {
      facetCursor++;
      continue;
    }
    if (f.index.byteStart < f.index.byteEnd) {
      const sub = text.slice(f.index.byteStart, f.index.byteEnd);
      if (!sub.trim()) yield { text: sub };
      else yield { text: sub, features: f.features };
    }
    textCursor = f.index.byteEnd;
    facetCursor++;
  } while (facetCursor < sorted.length);
  if (textCursor < text.length) {
    yield { text: text.slice(textCursor, text.length) };
  }
}

const resolveAtMentionHref = (
  feature: { atURI: string; href?: string },
  assetsBaseUrl: string,
): string => {
  if (feature.href) return feature.href;
  const path = atUriToUrl(feature.atURI);
  // atUriToUrl returns either an absolute http(s) URL or a leading-slash
  // path; absolutize relative paths against assetsBaseUrl so the link works
  // in mail clients that don't have a base.
  try {
    return new URL(path, assetsBaseUrl).toString();
  } catch {
    return path;
  }
};

function highlightFacetBackground(
  highlight: PubLeafletRichtextFacet.Highlight | undefined,
): string | undefined {
  const color = highlight?.color;
  if (!color || typeof color !== "object") return undefined;
  const { r, g, b } = color as { r?: number; g?: number; b?: number };
  if (typeof r !== "number" || typeof g !== "number" || typeof b !== "number") {
    return undefined;
  }
  const a = (color as { a?: number }).a;
  return typeof a === "number"
    ? `rgba(${r}, ${g}, ${b}, ${a / 100})`
    : rgbHex(r, g, b);
}

// Mirrors the web's default --highlight-1:
//   color-mix(in oklab, rgb(var(--accent-contrast)), rgb(var(--bg-page)) 75%)
// Gmail strips color-mix(), so we resolve it to a literal color at render time.
const defaultHighlightBackground = (theme: EmailTheme): string =>
  mixRgb(theme.accentBackground, theme.pageBackground, 75);

const RichTextSpans = ({
  plaintext,
  facets,
  theme,
  assetsBaseUrl,
}: {
  plaintext: string;
  facets?: PubLeafletRichtextFacet.Main[];
  theme: EmailTheme;
  assetsBaseUrl: string;
}) => {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  for (const seg of segments(plaintext, facets)) {
    const key = `s${i++}`;
    const features = seg.features;
    const link = features?.find(PubLeafletRichtextFacet.isLink);
    const didMention = features?.find(PubLeafletRichtextFacet.isDidMention);
    const atMention = features?.find(PubLeafletRichtextFacet.isAtMention);
    const isBold = !!features?.find(PubLeafletRichtextFacet.isBold);
    const isItalic = !!features?.find(PubLeafletRichtextFacet.isItalic);
    const isUnderline = !!features?.find(PubLeafletRichtextFacet.isUnderline);
    const isStrikethrough = !!features?.find(
      PubLeafletRichtextFacet.isStrikethrough,
    );
    const isCode = !!features?.find(PubLeafletRichtextFacet.isCode);
    const highlight = features?.find(PubLeafletRichtextFacet.isHighlight);
    const isHighlight = !!highlight;
    const highlightBackground =
      highlightFacetBackground(highlight) ?? defaultHighlightBackground(theme);

    const decorations: string[] = [];
    if (isUnderline) decorations.push("underline");
    if (isStrikethrough) decorations.push("line-through");

    const baseStyle: CSSProperties = {
      fontWeight: isBold ? "bold" : undefined,
      fontStyle: isItalic ? "italic" : undefined,
      textDecoration: decorations.length ? decorations.join(" ") : undefined,
      backgroundColor: isCode
        ? "rgba(0,0,0,0.06)"
        : isHighlight
          ? highlightBackground
          : undefined,
      fontFamily: isCode ? "monospace" : undefined,
      padding: isCode ? "1px 4px" : undefined,
      borderRadius: isCode ? 3 : undefined,
    };

    const content = renderTextWithBreaks(seg.text, key);

    if (didMention) {
      nodes.push(
        <Link
          key={key}
          href={didToBlueskyUrl(didMention.did)}
          style={{
            ...baseStyle,
            color: theme.accentBackground,
            textDecoration: baseStyle.textDecoration ?? "none",
            wordBreak: "break-word",
            overflowWrap: "break-word",
          }}
        >
          {content}
        </Link>,
      );
    } else if (atMention) {
      nodes.push(
        <Link
          key={key}
          href={resolveAtMentionHref(atMention, assetsBaseUrl)}
          style={{
            ...baseStyle,
            color: theme.accentBackground,
            textDecoration: baseStyle.textDecoration ?? "none",
            wordBreak: "break-word",
            overflowWrap: "break-word",
          }}
        >
          {content}
        </Link>,
      );
    } else if (link) {
      nodes.push(
        <Link
          key={key}
          href={link.uri.trim()}
          style={{
            ...baseStyle,
            color: theme.accentBackground,
            textDecoration: baseStyle.textDecoration ?? "underline",
            wordBreak: "break-word",
            overflowWrap: "break-word",
          }}
        >
          {content}
        </Link>,
      );
    } else if (
      isBold ||
      isItalic ||
      isUnderline ||
      isStrikethrough ||
      isCode ||
      isHighlight
    ) {
      nodes.push(
        <span key={key} style={baseStyle}>
          {content}
        </span>,
      );
    } else {
      nodes.push(<React.Fragment key={key}>{content}</React.Fragment>);
    }
  }
  return <>{nodes}</>;
};
