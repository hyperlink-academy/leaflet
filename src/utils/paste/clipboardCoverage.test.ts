import { expect, test } from "vitest";
import {
  Attributes,
  BLOCK_TYPES,
  type Attribute,
} from "src/replicache/attributes";
import {
  clipboardBlockAttributes,
  clipboardChildren,
  type ClipboardBlockType,
} from "./clipboardBlocks";

const handledByHTML = [
  "text",
  "heading",
  "blockquote",
  "code",
  "math",
  "image",
  "button",
  "horizontal-rule",
  "card",
  "embedded-canvas",
  "table",
] as const;
const NOT_COPYABLE = {
  mailbox:
    "Deprecated. Drafts, archives, and subscriber counts belong to the original mailbox.",
  rsvp: "Deprecated. A copy must not carry RSVP state.",
} as const;

const prefixes = {
  link: ["link/"],
  "standard-site-post": ["block/standard-site-post", "standard-site-post/"],
  "standard-site-publication": [
    "block/standard-site-publication",
    "standard-site-publication/",
  ],
  "bluesky-post": ["block/bluesky-post", "bluesky-post/"],
  "image-gallery": ["gallery/"],
  group: ["group/"],
  "posts-list": ["posts-list/"],
  "recommended-pubs": ["recommended-pubs/"],
  "post-header": ["post-header/"],
  signup: ["signup/"],
  datetime: ["block/date-time", "datetime/"],
  drawing: ["drawing/"],
  embed: ["embed/"],
  html: ["embed/", "html/"],
  poll: ["poll/", "poll-option/"],
  reply: ["reply/"],
  questions: ["questions/", "answer/"],
  "members-only-delimiter": ["block/members-only-"],
  mailbox: ["mailbox/"],
  rsvp: ["rsvp/"],
} satisfies Record<ClipboardBlockType | keyof typeof NOT_COPYABLE, string[]>;

const EXCLUDED: Partial<
  Record<keyof typeof prefixes, Partial<Record<Attribute, string>>>
> = {
  questions: {
    "questions/answer":
      "Reader submissions and their answer drafts stay with the original block.",
    "answer/question": "Belongs to an existing submission.",
    "answer/published": "Snapshot of an existing answer.",
  },
  mailbox: {
    "mailbox/draft": "Original mailbox draft.",
    "mailbox/archive": "Original mailbox archive.",
    "mailbox/subscriber-count": "Live reader state.",
  },
  html: { "embed/url": "Only URL embeds use a URL." },
  "bluesky-post": {
    "block/bluesky-post":
      "The URI is copied separately, and the thread is fetched on paste.",
    "bluesky-post/url":
      "Legacy attribute, also used for URI-only packed pages.",
  },
};

test("every block type has exactly one clipboard policy", () => {
  expect(
    [
      ...Object.keys(clipboardBlockAttributes),
      ...handledByHTML,
      ...Object.keys(NOT_COPYABLE),
    ].sort(),
  ).toEqual([...BLOCK_TYPES].sort());
});

test.each(Object.keys(prefixes) as (keyof typeof prefixes)[])(
  "%s attributes have an explicit clipboard policy",
  (type) => {
    const owned = Object.keys(Attributes).filter((attribute) =>
      prefixes[type].some((prefix) => attribute.startsWith(prefix)),
    );
    const allowed =
      type in clipboardBlockAttributes
        ? clipboardBlockAttributes[type as ClipboardBlockType]
        : [];
    const children =
      type === "poll" || type === "image-gallery"
        ? [
            clipboardChildren[type].reference,
            ...clipboardChildren[type].attributes,
          ]
        : [];
    const reviewed = [
      ...allowed,
      ...children,
      ...Object.keys(EXCLUDED[type] ?? {}),
    ];
    expect(owned.filter((attribute) => !reviewed.includes(attribute))).toEqual(
      [],
    );
  },
);
