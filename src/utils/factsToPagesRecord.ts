import {
  isWiderReleaseDelay,
  toAudienceUnion,
  widerReleaseTimeline,
  type AudiencePolicy,
} from "src/membership";
import * as Y from "yjs";
import * as base64 from "base64-js";
import { $Typed, UnicodeString } from "@atproto/api";
import { BlobRef } from "@atproto/lexicon";
import { DEFAULT_PAGE_LINK_DISPLAY } from "src/utils/pageLinkDisplay";
import {
  isQuestionsAudience,
  toSubmissionAudienceUnion,
} from "src/questionsAudience";

import {
  PubLeafletBlocksBlockquote,
  PubLeafletBlocksBskyPost,
  PubLeafletBlocksStandardSitePost,
  PubLeafletBlocksStandardSitePublication,
  PubLeafletBlocksButton,
  PubLeafletBlocksCode,
  PubLeafletBlocksDrawing,
  PubLeafletBlocksHeader,
  PubLeafletBlocksHorizontalRule,
  PubLeafletBlocksHtml,
  PubLeafletBlocksIframe,
  PubLeafletBlocksImage,
  PubLeafletBlocksImageGallery,
  PubLeafletBlocksMath,
  PubLeafletBlocksMembersOnlyDelimiter,
  PubLeafletBlocksOrderedList,
  PubLeafletBlocksPage,
  PubLeafletBlocksPoll,
  PubLeafletBlocksPostsList,
  PubLeafletBlocksRecommendedPubs,
  PubLeafletBlocksReply,
  PubLeafletBlocksQuestions,
  PubLeafletBlocksSignup,
  PubLeafletBlocksPostHeader,
  PubLeafletBlocksText,
  PubLeafletBlocksTable,
  PubLeafletBlocksUnorderedList,
  PubLeafletBlocksWebsite,
  PubLeafletPagesCanvas,
  PubLeafletPagesLinearDocument,
  PubLeafletPollDefinition,
  PubLeafletRichtextFacet,
  PubLeafletThemePage,
} from "lexicons/api";
import { ids } from "lexicons/api/lexicons";
import { drawingFills } from "components/Blocks/DrawingBlock/ink";

import { Block } from "components/Blocks/Block";
import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { scanIndexLocal } from "src/replicache/utils";
import { getBlocksWithTypeLocal } from "src/replicache/getBlocks";
import {
  byTablePosition,
  mapTableCells,
  tableFactIndex,
} from "src/replicache/table";
import { isTextBlock } from "src/utils/isTextBlock";
import { List, parseBlocksToList } from "src/utils/parseBlocksToList";
import { Delta, YJSFragmentToString } from "src/utils/yjsFragmentToString";
import {
  ColorToRGB,
  ColorToRGBA,
} from "components/ThemeManager/colorToLexicons";
import { ThemeDefaults } from "components/ThemeManager/themeUtils";
import { parseColor } from "@react-stately/color";

type ExcludeString<T> = T extends string ? (string extends T ? never : T) : T;

export type ProcessBlocksToPagesHooks = {
  /**
   * Resolve an image URL to a BlobRef. For publish, this uploads the blob to
   * the user's PDS. For preview, this synthesizes a BlobRef that carries the
   * URL through to the email template (no PDS side-effects).
   * `membersOnly` is true for images past the members-only delimiter
   * (including subpages linked from there) — content that gated publishes
   * strip from the PDS copy of the record.
   * Returning undefined causes the image block to be dropped.
   */
  uploadImage: (
    src: string,
    opts: { membersOnly: boolean },
  ) => Promise<BlobRef | undefined>;

  /**
   * Persist a poll definition record and return its at-uri / CID. For
   * publish, this writes to the PDS and (optionally) Supabase. For preview,
   * pass null to skip poll blocks entirely — they'll be rendered as
   * "unsupported" in the email.
   */
  uploadPoll:
    | ((
        entityId: string,
        record: PubLeafletPollDefinition.Record,
      ) => Promise<{ uri: string; cid: string } | undefined>)
    | null;
};

export type PageRecord =
  | $Typed<PubLeafletPagesLinearDocument.Main>
  | $Typed<PubLeafletPagesCanvas.Main>;

type ProcessBlocksToPagesResult = { pages: PageRecord[] };

function resolveHighlightColors(
  scan: ReturnType<typeof scanIndexLocal>,
  root_entity: string,
): HighlightColors {
  const result: HighlightColors = {};
  const slots: Array<{
    slot: "2" | "3";
    attribute: "theme/highlight-2" | "theme/highlight-3";
  }> = [
    { slot: "2", attribute: "theme/highlight-2" },
    { slot: "3", attribute: "theme/highlight-3" },
  ];
  for (const { slot, attribute } of slots) {
    const stored = scan.eav(root_entity, attribute)?.[0]?.data.value;
    // Mirror useColorAttribute's fallback: theme/highlight-2 and -3 facts are
    // only written when the user opens the color picker, so an uncustomized
    // leaflet has no fact and the editor shows the JS default. Without this
    // fallback, slot-2 and slot-3 highlights would publish without a color
    // and collapse to slot-1 styling on render.
    const colorString = stored ? `hsba(${stored})` : ThemeDefaults[attribute];
    try {
      result[slot] = ColorToRGB(parseColor(colorString));
    } catch {
      // ignore unparseable color values
    }
  }
  return result;
}

export async function processBlocksToPages(opts: {
  facts: Fact<Attribute>[];
  root_entity: string;
  // The page entity to serialize as the record's first page. Defaults to the
  // leaflet's first root/page; publication drafts pass each nav page here
  // (theme facts still resolve against root_entity).
  start_page?: string;
  hooks: ProcessBlocksToPagesHooks;
  publishedAt?: string;
}): Promise<ProcessBlocksToPagesResult> {
  const { facts, root_entity, hooks } = opts;
  const scan = scanIndexLocal(facts);
  const pages: ProcessBlocksToPagesResult["pages"] = [];

  const highlightColors = resolveHighlightColors(scan, root_entity);

  const footnoteContentResolver = (footnoteEntityID: string) => {
    const [content] = scan.eav(footnoteEntityID, "block/text");
    if (!content)
      return {
        plaintext: "",
        facets: [] as PubLeafletRichtextFacet.Main[],
      };
    const doc = new Y.Doc();
    const update = base64.toByteArray(content.data.value);
    Y.applyUpdate(doc, update);
    const nodes = doc.getXmlElement("prosemirror").toArray();
    const plaintext = YJSFragmentToString(nodes[0]);
    const { facets } = YJSFragmentToFacets(
      nodes[0],
      0,
      undefined,
      highlightColors,
    );
    return { plaintext, facets };
  };

  const getBlockContent = (
    b: string,
    getValue = (entity: string) =>
      scan.eav(entity, "block/text")[0]?.data.value,
  ) => {
    const value = getValue(b);
    if (!value) return ["", [] as PubLeafletRichtextFacet.Main[]] as const;
    const doc = new Y.Doc();
    const update = base64.toByteArray(value);
    Y.applyUpdate(doc, update);
    const nodes = doc.getXmlElement("prosemirror").toArray();
    const stringValue = YJSFragmentToString(nodes[0]);
    const { facets } = YJSFragmentToFacets(
      nodes[0],
      0,
      footnoteContentResolver,
      highlightColors,
    );
    return [stringValue, facets] as const;
  };

  const embedOrHtmlToRecord = async (b: Block) => {
    const [url] = scan.eav(b.entityID, "embed/url");
    // embed-typed blocks may carry an embed/html fact from before html
    // embeds were split into their own block type
    const [html] = scan.eav(b.entityID, "embed/html");
    const [height] = scan.eav(b.entityID, "embed/height");
    const [aspectRatio] = scan.eav(b.entityID, "embed/aspect-ratio");
    if (!url && !html) return;
    const blockHeight = Math.floor(height?.data.value || 600);
    const block: $Typed<
      PubLeafletBlocksHtml.Main | PubLeafletBlocksIframe.Main
    > = html
      ? {
          $type: "pub.leaflet.blocks.html",
          html: html.data.value,
          height: blockHeight,
        }
      : {
          $type: "pub.leaflet.blocks.iframe",
          url: url!.data.value,
          height: blockHeight,
        };
    if (aspectRatio) {
      const [w, h] = aspectRatio.data.value.split("/").map(Number);
      if (w && h) {
        block.aspectRatio = { width: w, height: h };
      }
    }
    return block;
  };

  const blockTypeToRecord: {
    [K in Fact<"block/type">["data"]["value"]]: (
      b: Block,
      membersOnly: boolean,
    ) => Promise<PubLeafletPagesLinearDocument.Block["block"] | undefined>;
  } = {
    datetime: async () => undefined,
    rsvp: async () => undefined,
    // Serialized by canvasBlocksToRecord, the only place a group can sit.
    group: async () => undefined,
    mailbox: async () => undefined,
    card: async (b, membersOnly) => {
      const [page] = scan.eav(b.entityID, "block/card");
      if (!page) return;
      pages.push(await pageToRecord(page.data.value, membersOnly));

      const [display] = scan.eav(b.entityID, "page-link/display");
      const block: $Typed<PubLeafletBlocksPage.Main> = {
        $type: "pub.leaflet.blocks.page",
        id: page.data.value,
      };
      if (display && display.data.value !== DEFAULT_PAGE_LINK_DISPLAY)
        block.display = display.data.value;
      return block;
    },
    "embedded-canvas": async (b, membersOnly) => {
      const [page] = scan.eav(b.entityID, "block/card");
      if (!page) return;
      pages.push(await pageToRecord(page.data.value, membersOnly));
      const [alt] = scan.eav(b.entityID, "image/alt");
      return {
        $type: ids.PubLeafletBlocksEmbeddedCanvas,
        id: page.data.value,
        ...(alt?.data.value && { alt: alt.data.value }),
      };
    },
    "bluesky-post": async (b) => {
      const [post] = scan.eav(b.entityID, "block/bluesky-post");
      if (!post || !post.data.value.post) return;
      const [hostFact] = scan.eav(b.entityID, "bluesky-post/host");
      const [viewFact] = scan.eav(b.entityID, "bluesky-post/view");
      const block: $Typed<PubLeafletBlocksBskyPost.Main> = {
        $type: ids.PubLeafletBlocksBskyPost,
        postRef: {
          uri: post.data.value.post.uri,
          cid: post.data.value.post.cid,
        },
        clientHost: hostFact?.data.value,
        ...(viewFact?.data.value === "media" && { view: "media" }),
      };
      return block;
    },
    "standard-site-post": async (b) => {
      const [uri] = scan.eav(b.entityID, "block/standard-site-post");
      if (!uri) return;
      const [sizeFact] = scan.eav(b.entityID, "standard-site-post/size");
      const [showPubThemeFact] = scan.eav(
        b.entityID,
        "standard-site-post/show-publication-theme",
      );
      const block: $Typed<PubLeafletBlocksStandardSitePost.Main> = {
        $type: ids.PubLeafletBlocksStandardSitePost,
        uri: uri.data.value,
        ...(sizeFact && { size: sizeFact.data.value }),
        ...(showPubThemeFact?.data.value === false && {
          showPublicationTheme: false,
        }),
      };
      return block;
    },
    "standard-site-publication": async (b) => {
      const [uri] = scan.eav(b.entityID, "block/standard-site-publication");
      if (!uri) return;
      const [showPubThemeFact] = scan.eav(
        b.entityID,
        "standard-site-publication/show-publication-theme",
      );
      const block: $Typed<PubLeafletBlocksStandardSitePublication.Main> = {
        $type: ids.PubLeafletBlocksStandardSitePublication,
        uri: uri.data.value,
        ...(showPubThemeFact?.data.value === false && {
          showPublicationTheme: false,
        }),
      };
      return block;
    },
    "horizontal-rule": async () => {
      const block: $Typed<PubLeafletBlocksHorizontalRule.Main> = {
        $type: ids.PubLeafletBlocksHorizontalRule,
      };
      return block;
    },
    "members-only-delimiter": async (b) => {
      // Sorted so an unchanged selection always serializes identically.
      const tierIds = scan
        .eav(b.entityID, "block/members-only-tier")
        .map((f) => f.data.value)
        .sort();
      const [audienceFact] = scan.eav(
        b.entityID,
        "block/members-only-audience",
      );
      // A block that predates the audience fact never had one asserted, so
      // its audience falls back to whatever its tier facts already imply —
      // matching the pre-audience lexicon's "empty tiers means every paid
      // tier" default instead of discarding those facts on republish.
      const audience =
        audienceFact?.data.value === "subscribers" ||
        audienceFact?.data.value === "paid" ||
        audienceFact?.data.value === "tiers"
          ? audienceFact.data.value
          : tierIds.length > 0
            ? "tiers"
            : "paid";
      const block: $Typed<PubLeafletBlocksMembersOnlyDelimiter.Main> = {
        $type: ids.PubLeafletBlocksMembersOnlyDelimiter,
        audience: toAudienceUnion(
          audience === "tiers" ? { audience, tierIds } : { audience },
        ),
      };
      const [timelineFact] = scan.eav(
        b.entityID,
        "block/members-only-wider-release-timeline",
      );
      const widerReleaseAt =
        timelineFact && isWiderReleaseDelay(timelineFact.data.value)
          ? widerReleaseTimeline(
              opts.publishedAt ?? new Date().toISOString(),
              timelineFact.data.value,
            )
          : null;
      if (widerReleaseAt) {
        const widerReleaseAudience: AudiencePolicy = scan.eav(
          b.entityID,
          "block/members-only-wider-release-audience",
        )[0]?.data.value ?? { audience: "public" };
        block.widerReleaseAt = widerReleaseAt;
        block.widerReleaseAudience = toAudienceUnion(
          widerReleaseAudience.audience === "tiers"
            ? {
                ...widerReleaseAudience,
                tierIds: [...widerReleaseAudience.tierIds].sort(),
              }
            : widerReleaseAudience,
        );
      }
      return block;
    },
    heading: async (b) => {
      const [headingLevel] = scan.eav(b.entityID, "block/heading-level");

      const [stringValue, facets] = getBlockContent(b.entityID);
      const block: $Typed<PubLeafletBlocksHeader.Main> = {
        $type: "pub.leaflet.blocks.header",
        level: Math.floor(headingLevel?.data.value || 1),
        plaintext: stringValue,
        ...(facets.length > 0 && { facets }),
      };
      return block;
    },
    blockquote: async (b) => {
      const [stringValue, facets] = getBlockContent(b.entityID);
      const block: $Typed<PubLeafletBlocksBlockquote.Main> = {
        $type: ids.PubLeafletBlocksBlockquote,
        plaintext: stringValue,
        ...(facets.length > 0 && { facets }),
      };
      return block;
    },
    text: async (b) => {
      const [stringValue, facets] = getBlockContent(b.entityID);
      const [textSize] = scan.eav(b.entityID, "block/text-size");
      const block: $Typed<PubLeafletBlocksText.Main> = {
        $type: ids.PubLeafletBlocksText,
        plaintext: stringValue,
        ...(facets.length > 0 && { facets }),
        ...(textSize && { textSize: textSize.data.value }),
      };
      return block;
    },
    table: async (b) => {
      const lookup = tableFactIndex(facts);
      const rows = lookup(b.entityID, "table/row").toSorted(byTablePosition);
      const columns = lookup(b.entityID, "table/column").toSorted(
        byTablePosition,
      );
      if (!rows.length || !columns.length) return;
      const [header] = lookup(b.entityID, "table/header-row");
      const [style] = lookup(b.entityID, "table/style");
      const [borders] = lookup(b.entityID, "table/borders");
      const columnAlignments = columns.map((column) => {
        const alignment = lookup(column.data.value, "table/column/alignment")[0]
          ?.data.value;
        return alignment === "right" || alignment === "center"
          ? alignment
          : "left";
      });
      const block: $Typed<PubLeafletBlocksTable.Main> = {
        $type: "pub.leaflet.blocks.table",
        rows: rows.map((row) => {
          const cells = mapTableCells(
            lookup(row.data.value, "table/row/cell"),
            (cell) => lookup(cell, "table/cell/column")[0]?.data.value,
          );
          return {
            cells: columns.map((column) => {
              const cell = cells.get(column.data.value);
              if (!cell) return { plaintext: "" };
              const [plaintext, facets] = getBlockContent(
                cell,
                (entity) => lookup(entity, "block/text")[0]?.data.value,
              );
              return { plaintext, ...(facets.length > 0 && { facets }) };
            }),
          };
        }),
        ...(header?.data.value === rows[0]?.data.value && { headerRow: true }),
        ...(style?.data.value === "striped" && { style: "striped" }),
        ...(borders?.data.value === false && { borders: false }),
        ...(columnAlignments.some((alignment) => alignment !== "left") && {
          columnAlignments,
        }),
      };
      return block;
    },
    embed: embedOrHtmlToRecord,
    html: embedOrHtmlToRecord,
    image: async (b, membersOnly) => {
      const [image] = scan.eav(b.entityID, "block/image");
      if (!image) return;
      const [altText] = scan.eav(b.entityID, "image/alt");
      const [fullBleed] = scan.eav(b.entityID, "image/full-bleed");
      const [maxWidth] = scan.eav(b.entityID, "image/max-width");
      const blobref = await hooks.uploadImage(image.data.src, { membersOnly });
      if (!blobref) return;
      const block: $Typed<PubLeafletBlocksImage.Main> = {
        $type: "pub.leaflet.blocks.image",
        image: blobref,
        aspectRatio: {
          height: Math.floor(image.data.height),
          width: Math.floor(image.data.width),
        },
        alt: altText ? altText.data.value : undefined,
        fullBleed: fullBleed?.data.value || undefined,
        ...(maxWidth !== undefined && {
          width: Math.floor(maxWidth.data.value),
        }),
      };
      return block;
    },
    "image-gallery": async (b, membersOnly) => {
      const imageFacts = scan
        .eav(b.entityID, "gallery/image")
        .toSorted((a, c) => (a.data.position > c.data.position ? 1 : -1));
      const images = (
        await Promise.all(
          imageFacts.map(async (f) => {
            const imageEntity = f.data.value;
            const [image] = scan.eav(imageEntity, "block/image");
            if (!image) return null;
            const [alt] = scan.eav(imageEntity, "image/alt");
            const blobref = await hooks.uploadImage(image.data.src, {
              membersOnly,
            });
            if (!blobref) return null;
            const galleryImage: PubLeafletBlocksImageGallery.Image = {
              $type: "pub.leaflet.blocks.imageGallery#image",
              image: blobref,
              aspectRatio: {
                width: Math.floor(image.data.width),
                height: Math.floor(image.data.height),
              },
              ...(alt ? { alt: alt.data.value } : {}),
            };
            return galleryImage;
          }),
        )
      ).filter((i): i is PubLeafletBlocksImageGallery.Image => i !== null);
      if (images.length === 0) return;

      const [format] = scan.eav(b.entityID, "gallery/format");
      const [gap] = scan.eav(b.entityID, "gallery/gap");
      const [maxWidth] = scan.eav(b.entityID, "gallery/max-width");
      const block: $Typed<PubLeafletBlocksImageGallery.Main> = {
        $type: "pub.leaflet.blocks.imageGallery",
        images,
        ...(format && { format: format.data.value }),
        ...(gap !== undefined && { gap: Math.floor(gap.data.value) }),
        ...(maxWidth !== undefined && {
          maxWidth: Math.floor(maxWidth.data.value),
        }),
      };
      return block;
    },
    link: async (b, membersOnly) => {
      const [previewImage] = scan.eav(b.entityID, "link/preview");
      const [description] = scan.eav(b.entityID, "link/description");
      const [src] = scan.eav(b.entityID, "link/url");
      if (!src) return;
      const blobref = previewImage
        ? await hooks.uploadImage(previewImage.data.src, { membersOnly })
        : undefined;
      const [title] = scan.eav(b.entityID, "link/title");
      const block: $Typed<PubLeafletBlocksWebsite.Main> = {
        $type: "pub.leaflet.blocks.website",
        previewImage: blobref,
        src: src.data.value,
        description: description?.data.value,
        title: title?.data.value,
      };
      return block;
    },
    code: async (b) => {
      const [language] = scan.eav(b.entityID, "block/code-language");
      const [code] = scan.eav(b.entityID, "block/code");
      const [theme] = scan.eav(root_entity, "theme/code-theme");
      const block: $Typed<PubLeafletBlocksCode.Main> = {
        $type: "pub.leaflet.blocks.code",
        language: language?.data.value,
        plaintext: code?.data.value || "",
        syntaxHighlightingTheme: theme?.data.value,
      };
      return block;
    },
    drawing: async (b) => {
      const [viewBox] = scan.eav(b.entityID, "drawing/view-box");
      const strokes = scan
        .eav(b.entityID, "drawing/stroke")
        .toSorted((x, y) => (x.id < y.id ? -1 : 1));
      if (!viewBox || strokes.length === 0) return;
      const box = viewBox.data.value;
      const block: $Typed<PubLeafletBlocksDrawing.Main> = {
        $type: "pub.leaflet.blocks.drawing",
        viewBox: {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.max(1, Math.round(box.width)),
          height: Math.max(1, Math.round(box.height)),
        },
        strokes: strokes.map(({ data: { value: stroke } }) => ({
          points: stroke.points.map(Math.round),
          color: stroke.color,
          size: Math.max(1, Math.round(stroke.size)),
          ...(stroke.simulatePressure && { simulatePressure: true }),
        })),
      };
      const fills = drawingFills(
        strokes.map((s) => ({ id: s.id, stroke: s.data.value })),
      );
      if (fills.length > 0)
        block.fills = fills.map(({ fill }) => ({
          points: fill.points.map(Math.round),
          color: fill.color,
        }));
      return block;
    },
    math: async (b) => {
      const [math] = scan.eav(b.entityID, "block/math");
      const block: $Typed<PubLeafletBlocksMath.Main> = {
        $type: "pub.leaflet.blocks.math",
        tex: math?.data.value || "",
      };
      return block;
    },
    poll: async (b) => {
      if (!hooks.uploadPoll) return;

      const pollOptions = scan.eav(b.entityID, "poll/options");
      const options: PubLeafletPollDefinition.Option[] = pollOptions.map(
        (opt) => {
          const optionName = scan.eav(opt.data.value, "poll-option/name")?.[0];
          return {
            $type: "pub.leaflet.poll.definition#option",
            text: optionName?.data.value || "",
          };
        },
      );

      const pollRecord: PubLeafletPollDefinition.Record = {
        $type: "pub.leaflet.poll.definition",
        name: "Poll",
        options,
      };

      const result = await hooks.uploadPoll(b.entityID, pollRecord);
      if (!result) return;

      const block: $Typed<PubLeafletBlocksPoll.Main> = {
        $type: "pub.leaflet.blocks.poll",
        pollRef: {
          uri: result.uri,
          cid: result.cid,
        },
      };
      return block;
    },
    button: async (b) => {
      const [text] = scan.eav(b.entityID, "button/text");
      const [url] = scan.eav(b.entityID, "button/url");
      if (!text || !url) return;
      const block: $Typed<PubLeafletBlocksButton.Main> = {
        $type: "pub.leaflet.blocks.button",
        text: text.data.value,
        url: url.data.value,
      };
      return block;
    },
    "posts-list": async (b) => {
      const [viewFact] = scan.eav(b.entityID, "posts-list/view");
      const [highlightFact] = scan.eav(
        b.entityID,
        "posts-list/highlight-first-post",
      );
      const [showPageCountFact] = scan.eav(
        b.entityID,
        "posts-list/show-page-count",
      );
      const filterTagFacts = scan.eav(b.entityID, "posts-list/filter-tag");
      const filterByTags = filterTagFacts.map((f) => f.data.value);
      const [limitFact] = scan.eav(b.entityID, "posts-list/limit");
      const limit = limitFact?.data.value;
      const [readerControlsFact] = scan.eav(
        b.entityID,
        "posts-list/reader-controls",
      );
      const readerControls = readerControlsFact?.data.value;
      const [readerSearchFact] = scan.eav(
        b.entityID,
        "posts-list/reader-search",
      );
      const [readerTagFilterFact] = scan.eav(
        b.entityID,
        "posts-list/reader-tag-filter",
      );
      const [readerSortFact] = scan.eav(b.entityID, "posts-list/reader-sort");
      const block: $Typed<PubLeafletBlocksPostsList.Main> = {
        $type: "pub.leaflet.blocks.postsList",
        ...(viewFact && { view: viewFact.data.value }),
        ...(highlightFact && { highlightFirstPost: highlightFact.data.value }),
        ...(showPageCountFact && {
          showPageCount: showPageCountFact.data.value,
        }),
        ...(filterByTags.length > 0 && { filterByTags }),
        ...(limit && limit > 0 && { limit }),
        // The sub-flags only mean anything under readerControls, and each
        // defaults to true, so write them all whenever it's on.
        ...(readerControls && {
          readerControls: true,
          readerSearch: readerSearchFact?.data.value ?? true,
          readerTagFilter: readerTagFilterFact?.data.value ?? true,
          readerSort: readerSortFact?.data.value ?? true,
        }),
      };
      return block;
    },
    "recommended-pubs": async (b) => {
      const [compactFact] = scan.eav(b.entityID, "recommended-pubs/compact");
      const block: $Typed<PubLeafletBlocksRecommendedPubs.Main> = {
        $type: "pub.leaflet.blocks.recommendedPubs",
        ...(compactFact && { compact: compactFact.data.value }),
      };
      return block;
    },
    reply: async (b) => {
      const [buttonText] = scan.eav(b.entityID, "reply/button-text");
      const [promptText] = scan.eav(b.entityID, "reply/prompt-text");
      const [showTheme] = scan.eav(b.entityID, "reply/show-publication-theme");
      const [audience] = scan.eav(b.entityID, "reply/audience");
      const [closesAt] = scan.eav(b.entityID, "reply/closes-at");
      const submissionAudience = isQuestionsAudience(audience?.data.value)
        ? toSubmissionAudienceUnion(audience.data.value, [
            ...new Set(
              scan
                .eav(b.entityID, "reply/audience-tier")
                .map((f) => f.data.value),
            ),
          ])
        : undefined;
      const block: $Typed<PubLeafletBlocksReply.Main> = {
        $type: "pub.leaflet.blocks.reply",
        ...(buttonText?.data.value && { buttonText: buttonText.data.value }),
        ...(promptText?.data.value && { promptText: promptText.data.value }),
        ...(showTheme?.data.value === false && { showPublicationTheme: false }),
        ...(submissionAudience && { audience: submissionAudience }),
        ...(closesAt?.data.value && { closesAt: closesAt.data.value }),
        key: b.entityID,
      };
      return block;
    },
    questions: async (b) => {
      const [buttonText] = scan.eav(b.entityID, "questions/button-text");
      const [audience] = scan.eav(b.entityID, "questions/audience");
      const [closesAt] = scan.eav(b.entityID, "questions/closes-at");
      const submissionAudience = isQuestionsAudience(audience?.data.value)
        ? toSubmissionAudienceUnion(audience.data.value, [
            ...new Set(
              scan
                .eav(b.entityID, "questions/audience-tier")
                .map((f) => f.data.value),
            ),
          ])
        : undefined;
      const [showPending] = scan.eav(b.entityID, "questions/show-pending");
      const block: $Typed<PubLeafletBlocksQuestions.Main> = {
        $type: "pub.leaflet.blocks.questions",
        ...(buttonText?.data.value && { buttonText: buttonText.data.value }),
        ...(submissionAudience && { audience: submissionAudience }),
        ...(closesAt?.data.value && { closesAt: closesAt.data.value }),
        ...(showPending?.data.value && { showPending: true }),
        key: b.entityID,
      };
      return block;
    },
    "post-header": async (b) => {
      const [compactFact] = scan.eav(b.entityID, "post-header/compact");
      const block: $Typed<PubLeafletBlocksPostHeader.Main> = {
        $type: ids.PubLeafletBlocksPostHeader,
        ...(compactFact?.data.value && { compact: true }),
      };
      return block;
    },
    signup: async () => {
      const block: $Typed<PubLeafletBlocksSignup.Main> = {
        $type: ids.PubLeafletBlocksSignup,
      };
      return block;
    },
  };

  const startPage =
    opts.start_page ?? scan.eav(root_entity, "root/page")?.[0]?.data.value;
  if (!startPage) throw new Error("No root page");

  pages.unshift(await pageToRecord(startPage, false));

  return { pages };

  async function pageToRecord(
    pageID: string,
    membersOnly: boolean,
  ): Promise<PageRecord> {
    const theme = pageThemeToRecord(pageID);
    if (scan.eav(pageID, "page/type")[0]?.data.value !== "canvas")
      return {
        $type: "pub.leaflet.pages.linearDocument",
        id: pageID,
        blocks: await blocksToRecord(
          getBlocksWithTypeLocal(facts, pageID),
          membersOnly,
        ),
        ...(theme && { theme }),
      };
    const mobileView = scan.eav(pageID, "canvas/mobile-view")[0]?.data.value;
    const fixedWidth = scan.eav(pageID, "canvas/fixed-width")[0]?.data.value;
    const fixedHeight = scan.eav(pageID, "canvas/fixed-height")[0]?.data.value;
    const pattern = scan.eav(pageID, "canvas/background-pattern")[0]?.data
      .value;
    return {
      $type: "pub.leaflet.pages.canvas",
      id: pageID,
      blocks: await canvasBlocksToRecord(pageID, membersOnly),
      ...(theme && { theme }),
      ...(pattern && { pattern }),
      ...(await canvasBackgroundToRecord(pageID, membersOnly)),
      ...(fixedWidth && fixedHeight
        ? { width: Math.floor(fixedWidth), height: Math.floor(fixedHeight) }
        : {}),
      ...(mobileView && mobileView !== "unconstrained" && { mobileView }),
      ...(scan.eav(pageID, "canvas/lock-viewer-zoom")[0]?.data.value && {
        lockViewerZoom: true,
      }),
    };
  }

  function pageThemeToRecord(
    pageID: string,
  ): PubLeafletThemePage.Main | undefined {
    const color = (
      attribute:
        | "theme/card-background"
        | "theme/primary"
        | "theme/accent-background"
        | "theme/accent-text",
    ) => {
      const value = scan.eav(pageID, attribute)[0]?.data.value;
      return value ? parseColor(`hsba(${value})`) : undefined;
    };
    const pageBackground = color("theme/card-background");
    const primary = color("theme/primary");
    const accentBackground = color("theme/accent-background");
    const accentText = color("theme/accent-text");
    if (!pageBackground && !primary && !accentBackground && !accentText) return;
    return {
      $type: "pub.leaflet.theme.page",
      ...(pageBackground && { pageBackground: ColorToRGBA(pageBackground) }),
      ...(primary && { primary: ColorToRGB(primary) }),
      ...(accentBackground && {
        accentBackground: ColorToRGB(accentBackground),
      }),
      ...(accentText && { accentText: ColorToRGB(accentText) }),
    };
  }

  async function canvasBackgroundToRecord(
    pageID: string,
    membersOnly: boolean,
  ): Promise<{ background?: PubLeafletPagesCanvas.Background }> {
    const [image] = scan.eav(pageID, "theme/card-background-image");
    if (!image) return {};
    const blobref = await hooks.uploadImage(image.data.src, { membersOnly });
    if (!blobref) return {};
    const tileWidth = scan.eav(pageID, "theme/card-background-image-repeat")[0]
      ?.data.value;
    const opacity = scan.eav(pageID, "theme/card-background-image-opacity")[0]
      ?.data.value;
    return {
      background: {
        $type: "pub.leaflet.pages.canvas#background",
        image: blobref,
        ...(tileWidth && { width: Math.floor(tileWidth) }),
        ...(opacity !== undefined &&
          opacity < 1 && { opacity: Math.round(opacity * 100) }),
      },
    };
  }

  function blockAlignment(
    entityID: string,
  ): ExcludeString<PubLeafletPagesLinearDocument.Block["alignment"]> {
    const value = scan.eav(entityID, "block/text-alignment")[0]?.data.value;
    return value === "center"
      ? "lex:pub.leaflet.pages.linearDocument#textAlignCenter"
      : value === "right"
        ? "lex:pub.leaflet.pages.linearDocument#textAlignRight"
        : value === "justify"
          ? "lex:pub.leaflet.pages.linearDocument#textAlignJustify"
          : value === "left"
            ? "lex:pub.leaflet.pages.linearDocument#textAlignLeft"
            : undefined;
  }

  async function blocksToRecord(
    blocks: Block[],
    membersOnly: boolean,
  ): Promise<PubLeafletPagesLinearDocument.Block[]> {
    const parsedBlocks = parseBlocksToList(blocks);
    // Blocks past the delimiter are members-only; the delimiter itself stays
    // public as the paywall anchor. It can only be a top-level block, never
    // inside a list.
    const delimiterIndex = parsedBlocks.findIndex(
      (b) => b.type === "block" && b.block.type === "members-only-delimiter",
    );
    return (
      await Promise.all(
        parsedBlocks.map(async (blockOrList, blockIndex) => {
          const blockMembersOnly =
            membersOnly ||
            (delimiterIndex !== -1 && blockIndex > delimiterIndex);
          if (blockOrList.type === "block") {
            const alignment = blockAlignment(blockOrList.block.entityID);
            const b = await blockToRecord(blockOrList.block, blockMembersOnly);
            if (!b) return [];
            const block: PubLeafletPagesLinearDocument.Block = {
              $type: "pub.leaflet.pages.linearDocument#block",
              block: b,
            };
            if (alignment) block.alignment = alignment;
            return [block];
          } else {
            const runs = splitListByStyle(blockOrList.children);
            const out = await Promise.all(
              runs.map(async (run) => {
                if (run.style === "ordered") {
                  const block: PubLeafletPagesLinearDocument.Block = {
                    $type: "pub.leaflet.pages.linearDocument#block",
                    block: {
                      $type: "pub.leaflet.blocks.orderedList",
                      startIndex:
                        run.children[0].block.listData?.listStart || 1,
                      children: await orderedChildrenToRecord(
                        run.children,
                        blockMembersOnly,
                      ),
                    },
                  };
                  return block;
                } else {
                  const block: PubLeafletPagesLinearDocument.Block = {
                    $type: "pub.leaflet.pages.linearDocument#block",
                    block: {
                      $type: "pub.leaflet.blocks.unorderedList",
                      children: await unorderedChildrenToRecord(
                        run.children,
                        blockMembersOnly,
                      ),
                    },
                  };
                  return block;
                }
              }),
            );
            return out;
          }
        }),
      )
    ).flat();
  }

  function splitListByStyle(children: List[]) {
    const runs: { style: "ordered" | "unordered"; children: List[] }[] = [];
    for (const child of children) {
      const style: "ordered" | "unordered" =
        child.block.listData?.listStyle === "ordered" ? "ordered" : "unordered";
      const last = runs[runs.length - 1];
      if (last && last.style === style) {
        last.children.push(child);
      } else {
        runs.push({ style, children: [child] });
      }
    }
    return runs;
  }

  async function unorderedChildrenToRecord(
    children: List[],
    membersOnly: boolean,
  ): Promise<PubLeafletBlocksUnorderedList.ListItem[]> {
    return (
      await Promise.all(
        children.map(async (child) => {
          const content = await blockToRecord(child.block, membersOnly);
          if (!content) return [];
          const record: PubLeafletBlocksUnorderedList.ListItem = {
            $type: "pub.leaflet.blocks.unorderedList#listItem",
            content,
            ...(child.block.listData?.checklist && {
              checked: child.block.listData.checked ?? false,
            }),
          };
          const sameStyle = child.children.filter(
            (c) => c.block.listData?.listStyle !== "ordered",
          );
          const diffStyle = child.children.filter(
            (c) => c.block.listData?.listStyle === "ordered",
          );
          if (sameStyle.length > 0) {
            record.children = await unorderedChildrenToRecord(
              sameStyle,
              membersOnly,
            );
          }
          if (diffStyle.length > 0) {
            record.orderedListChildren = {
              $type: "pub.leaflet.blocks.orderedList",
              children: await orderedChildrenToRecord(diffStyle, membersOnly),
            };
          }
          return record;
        }),
      )
    ).flat();
  }

  async function orderedChildrenToRecord(
    children: List[],
    membersOnly: boolean,
  ): Promise<PubLeafletBlocksOrderedList.ListItem[]> {
    return (
      await Promise.all(
        children.map(async (child) => {
          const content = await blockToRecord(child.block, membersOnly);
          if (!content) return [];
          const record: PubLeafletBlocksOrderedList.ListItem = {
            $type: "pub.leaflet.blocks.orderedList#listItem",
            content,
            ...(child.block.listData?.checklist && {
              checked: child.block.listData.checked ?? false,
            }),
          };
          const sameStyle = child.children.filter(
            (c) => c.block.listData?.listStyle === "ordered",
          );
          const diffStyle = child.children.filter(
            (c) => c.block.listData?.listStyle !== "ordered",
          );
          if (sameStyle.length > 0) {
            record.children = await orderedChildrenToRecord(
              sameStyle,
              membersOnly,
            );
          }
          if (diffStyle.length > 0) {
            record.unorderedListChildren = {
              $type: "pub.leaflet.blocks.unorderedList",
              children: await unorderedChildrenToRecord(diffStyle, membersOnly),
            };
          }
          return record;
        }),
      )
    ).flat();
  }

  async function blockToRecord(b: Block, membersOnly: boolean) {
    // Own-property check: block/type values outside the union (legacy rows,
    // or a newer client mid-deploy) must drop the block like before — an
    // inherited key ("toString") or a missing one would otherwise crash the
    // whole publish.
    if (!Object.prototype.hasOwnProperty.call(blockTypeToRecord, b.type)) {
      return undefined;
    }
    return blockTypeToRecord[b.type](b, membersOnly);
  }

  async function canvasBlocksToRecord(
    pageID: string,
    membersOnly: boolean,
  ): Promise<PubLeafletPagesCanvas.Block[]> {
    return (
      await Promise.all(
        scan.eav(pageID, "canvas/block").map(async (canvasBlock) => {
          const blockEntity = canvasBlock.data.value;
          const [blockType] = scan.eav(blockEntity, "block/type");
          if (!blockType) return null;

          let content: PubLeafletPagesCanvas.Block["block"] | undefined;
          if (blockType.data.value === "group") {
            const blocks = await blocksToRecord(
              getBlocksWithTypeLocal(facts, blockEntity),
              membersOnly,
            );
            if (blocks.length > 0)
              content = { $type: "pub.leaflet.pages.linearDocument", blocks };
          } else
            content = await blockToRecord(
              {
                type: blockType.data.value,
                entityID: blockEntity,
                parent: pageID,
                position: "",
                factID: canvasBlock.id,
              },
              membersOnly,
            );
          if (!content) return null;

          const [width] = scan.eav(blockEntity, "canvas/block/width");
          const [rotation] = scan.eav(blockEntity, "canvas/block/rotation");
          const [stackOrder] = scan.eav(
            blockEntity,
            "canvas/block/stack-order",
          );
          // The editor only aligns the text of a lone canvas block.
          const alignment = isTextBlock[blockType.data.value]
            ? blockAlignment(blockEntity)
            : undefined;

          return {
            $type: "pub.leaflet.pages.canvas#block",
            block: content,
            x: Math.floor(canvasBlock.data.position.x),
            y: Math.floor(canvasBlock.data.position.y),
            width: Math.floor(width?.data.value || 360),
            ...(rotation && { rotation: Math.round(rotation.data.value) }),
            ...(stackOrder && { stackOrder: stackOrder.data.value }),
            ...(alignment && { alignment }),
          } satisfies PubLeafletPagesCanvas.Block;
        }),
      )
    ).filter((b) => b !== null);
  }
}

type HighlightColors = Partial<
  Record<"1" | "2" | "3", PubLeafletRichtextFacet.Highlight["color"]>
>;

function YJSFragmentToFacets(
  node: Y.XmlElement | Y.XmlText | Y.XmlHook,
  byteOffset: number = 0,
  footnoteContentResolver?: (footnoteEntityID: string) => {
    plaintext: string;
    facets: PubLeafletRichtextFacet.Main[];
  },
  highlightColors?: HighlightColors,
): { facets: PubLeafletRichtextFacet.Main[]; byteLength: number } {
  if (node.constructor === Y.XmlElement) {
    if (node.nodeName === "footnote") {
      const footnoteEntityID = node.getAttribute("footnoteEntityID") || "";
      const placeholder = "*";
      const unicodestring = new UnicodeString(placeholder);
      const footnoteContent = footnoteContentResolver?.(footnoteEntityID);
      const facet: PubLeafletRichtextFacet.Main = {
        index: {
          byteStart: byteOffset,
          byteEnd: byteOffset + unicodestring.length,
        },
        features: [
          {
            $type: "pub.leaflet.richtext.facet#footnote",
            footnoteId: footnoteEntityID,
            contentPlaintext: footnoteContent?.plaintext || "",
            ...(footnoteContent?.facets?.length
              ? { contentFacets: footnoteContent.facets }
              : {}),
          },
        ],
      };
      return { facets: [facet], byteLength: unicodestring.length };
    }

    if (node.nodeName === "didMention") {
      const text = node.getAttribute("text") || "";
      const unicodestring = new UnicodeString(text);
      const facet: PubLeafletRichtextFacet.Main = {
        index: {
          byteStart: byteOffset,
          byteEnd: byteOffset + unicodestring.length,
        },
        features: [
          {
            $type: "pub.leaflet.richtext.facet#didMention",
            did: node.getAttribute("did"),
          },
        ],
      };
      return { facets: [facet], byteLength: unicodestring.length };
    }

    if (node.nodeName === "atMention") {
      const text = node.getAttribute("text") || "";
      const unicodestring = new UnicodeString(text);
      const facet: PubLeafletRichtextFacet.Main = {
        index: {
          byteStart: byteOffset,
          byteEnd: byteOffset + unicodestring.length,
        },
        features: [
          {
            $type: "pub.leaflet.richtext.facet#atMention",
            atURI: node.getAttribute("atURI"),
            ...(node.getAttribute("href")
              ? { href: node.getAttribute("href") }
              : {}),
          },
        ],
      };
      return { facets: [facet], byteLength: unicodestring.length };
    }

    if (node.nodeName === "hard_break") {
      const unicodestring = new UnicodeString("\n");
      return { facets: [], byteLength: unicodestring.length };
    }

    const allFacets: PubLeafletRichtextFacet.Main[] = [];
    let currentOffset = byteOffset;
    for (const child of node.toArray()) {
      const result = YJSFragmentToFacets(
        child,
        currentOffset,
        footnoteContentResolver,
        highlightColors,
      );
      allFacets.push(...result.facets);
      currentOffset += result.byteLength;
    }
    return { facets: allFacets, byteLength: currentOffset - byteOffset };
  }

  if (node.constructor === Y.XmlText) {
    const facets: PubLeafletRichtextFacet.Main[] = [];
    const delta = node.toDelta() as Delta[];
    let byteStart = byteOffset;
    let totalLength = 0;
    for (const d of delta) {
      const unicodestring = new UnicodeString(d.insert);
      const facet: PubLeafletRichtextFacet.Main = {
        index: {
          byteStart,
          byteEnd: byteStart + unicodestring.length,
        },
        features: [],
      };

      if (d.attributes?.strikethrough)
        facet.features.push({
          $type: "pub.leaflet.richtext.facet#strikethrough",
        });

      if (d.attributes?.code)
        facet.features.push({ $type: "pub.leaflet.richtext.facet#code" });
      if (d.attributes?.highlight) {
        const slot = d.attributes.highlight.color as "1" | "2" | "3";
        const resolvedColor =
          slot && slot !== "1" ? highlightColors?.[slot] : undefined;
        facet.features.push({
          $type: "pub.leaflet.richtext.facet#highlight",
          ...(resolvedColor ? { color: resolvedColor } : {}),
        });
      }
      if (d.attributes?.underline)
        facet.features.push({ $type: "pub.leaflet.richtext.facet#underline" });
      if (d.attributes?.strong)
        facet.features.push({ $type: "pub.leaflet.richtext.facet#bold" });
      if (d.attributes?.em)
        facet.features.push({ $type: "pub.leaflet.richtext.facet#italic" });
      if (d.attributes?.link)
        facet.features.push({
          $type: "pub.leaflet.richtext.facet#link",
          uri: d.attributes.link.href,
        });
      if (facet.features.length > 0) facets.push(facet);
      byteStart += unicodestring.length;
      totalLength += unicodestring.length;
    }
    return { facets, byteLength: totalLength };
  }
  return { facets: [], byteLength: 0 };
}
