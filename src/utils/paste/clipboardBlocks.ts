import { Attributes, type Attribute } from "src/replicache/attributes";
import type { Fact } from "src/replicache";
import type { DeepReadonlyObject } from "replicache";
import { isWiderReleaseDelay } from "src/membership";

// Only author-owned configuration goes on the clipboard. In particular,
// reply/question instances and poll options are recreated with fresh IDs.
export const clipboardBlockAttributes = {
  link: ["link/url", "link/title", "link/description", "link/preview"],
  "standard-site-post": [
    "block/standard-site-post",
    "standard-site-post/size",
    "standard-site-post/show-publication-theme",
  ],
  "standard-site-publication": [
    "block/standard-site-publication",
    "standard-site-publication/show-publication-theme",
  ],
  "bluesky-post": ["bluesky-post/host", "bluesky-post/view"],
  "image-gallery": ["gallery/format", "gallery/gap", "gallery/max-width"],
  group: [],
  "posts-list": [
    "posts-list/view",
    "posts-list/highlight-first-post",
    "posts-list/show-page-count",
    "posts-list/filter-tag",
    "posts-list/limit",
    "posts-list/reader-controls",
    "posts-list/reader-search",
    "posts-list/reader-tag-filter",
    "posts-list/reader-sort",
  ],
  "recommended-pubs": ["recommended-pubs/compact"],
  "post-header": ["post-header/compact"],
  signup: [],
  datetime: ["block/date-time", "block/text-alignment"],
  drawing: ["drawing/stroke", "drawing/view-box", "image/alt"],
  embed: ["embed/url", "embed/html", "embed/height", "embed/aspect-ratio"],
  html: ["embed/html", "embed/height", "embed/aspect-ratio"],
  poll: [],
  reply: [
    "reply/button-text",
    "reply/prompt-text",
    "reply/show-publication-theme",
    "reply/audience",
    "reply/audience-tier",
    "reply/closes-at",
  ],
  questions: [
    "questions/button-text",
    "questions/audience",
    "questions/show-pending",
    "questions/audience-tier",
    "questions/closes-at",
  ],
  "members-only-delimiter": [
    "block/members-only-audience",
    "block/members-only-tier",
    "block/members-only-wider-release-timeline",
    "block/members-only-wider-release-audience",
  ],
} satisfies Partial<Record<Fact<"block/type">["data"]["value"], Attribute[]>>;

export type ClipboardBlockType = keyof typeof clipboardBlockAttributes;
export const clipboardBlockSelector = "div[data-leaflet-block]";
export const clipboardSelectionAttribute = "data-leaflet-selection";

export function hasLeafletClipboardMarkup(html: string) {
  return (
    html.includes(`${clipboardSelectionAttribute}=`) ||
    html.includes("data-leaflet-block=")
  );
}

export function isClipboardBlockType(
  type: string | null,
): type is ClipboardBlockType {
  return type !== null && Object.hasOwn(clipboardBlockAttributes, type);
}

export const clipboardChildren = {
  "image-gallery": {
    reference: "gallery/image",
    attributes: ["block/image", "image/alt", "image/name"],
  },
  poll: { reference: "poll/options", attributes: ["poll-option/name"] },
} as const;

export type ClipboardFact = DeepReadonlyObject<
  Pick<Fact<Attribute>, "attribute" | "data">
>;
export type ClipboardConfig = {
  facts: ClipboardFact[];
  children?: ClipboardFact[][];
  publication?: string;
  canvasWidth?: number;
  blueskyURI?: string;
};

export function webClipboardURL(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {}
}

export function isClipboardDeadline(attribute: string) {
  return attribute === "reply/closes-at" || attribute === "questions/closes-at";
}

export function isFutureClipboardDeadline(value: unknown) {
  return typeof value === "string" && Date.parse(value) > Date.now();
}

export function readClipboardFacts(
  raw: unknown,
  allowed: readonly Attribute[],
) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((fact): fact is ClipboardFact => {
    if (!fact || !allowed.includes(fact.attribute) || !fact.data) return false;
    const { attribute, data } = fact;
    if (data.type !== Attributes[attribute as Attribute].type) return false;
    switch (data.type) {
      case "number":
        return Number.isFinite(data.value);
      case "boolean":
        return typeof data.value === "boolean";
      case "audience-union":
        return (
          ["public", "subscribers", "paid"].includes(data.value?.audience) ||
          (data.value?.audience === "tiers" &&
            Array.isArray(data.value.tierIds) &&
            data.value.tierIds.every(
              (id: unknown) => typeof id === "string" && id.length > 0,
            ))
        );
      case "image":
        return !!webClipboardURL(data.src);
      case "date-time":
        return (
          typeof data.value === "string" &&
          Number.isFinite(Date.parse(data.value))
        );
      case "ink-stroke": {
        const stroke = data.value;
        const points = (value: unknown, stride: number) =>
          Array.isArray(value) &&
          value.length % stride === 0 &&
          value.every(Number.isFinite);
        return (
          stroke &&
          points(stroke.points, 3) &&
          typeof stroke.color === "string" &&
          Number.isFinite(stroke.size) &&
          (!stroke.fill ||
            (points(stroke.fill.points, 2) &&
              typeof stroke.fill.color === "string"))
        );
      }
      case "view-box": {
        const box = data.value;
        return (
          box &&
          [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
          box.width > 0 &&
          box.height > 0
        );
      }
      case "bluesky-post":
        return !!data.value && typeof data.value === "object";
      default:
        if (attribute === "block/members-only-wider-release-timeline")
          return isWiderReleaseDelay(data.value);
        if (isClipboardDeadline(attribute))
          return isFutureClipboardDeadline(data.value);
        return (
          typeof data.value === "string" &&
          ((attribute !== "embed/url" && attribute !== "link/url") ||
            !!webClipboardURL(data.value))
        );
    }
  });
}
