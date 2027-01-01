import { LexiconDoc } from "@atproto/lexicon";
import {
  ColorUnion,
  PubLeafletThemeBackgroundImage,
  PubLeafletThemeWordmark,
} from "./theme";

export const PubLeafletPublication: LexiconDoc = {
  lexicon: 1,
  id: "pub.leaflet.publication",
  defs: {
    main: {
      type: "record",
      key: "tid",
      description: "Record declaring a publication",
      record: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string", maxLength: 2000 },
          base_path: { type: "string" },
          description: { type: "string", maxLength: 2000 },
          icon: { type: "blob", accept: ["image/*"], maxSize: 1000000 },
          theme: { type: "ref", ref: "#theme" },
          preferences: { type: "ref", ref: "#preferences" },
        },
      },
    },
    preferences: {
      type: "object",
      properties: {
        showInDiscover: { type: "boolean", default: true },
        showComments: { type: "boolean", default: true },
        showMentions: { type: "boolean", default: true },
        showPrevNext: { type: "boolean", default: true },
        showFirstLast: { type: "boolean", default: false },
        // Which way along the row posts get newer: "rtl" puts the newer post on
        // the left, "ltr" puts it on the right.
        prevNextDirection: {
          type: "string",
          knownValues: ["ltr", "rtl"],
          default: "rtl",
        },
        showRecommends: { type: "boolean", default: true },
        showOtherPublicationsInTags: { type: "boolean", default: true },
      },
    },
    theme: {
      type: "object",
      properties: {
        backgroundColor: ColorUnion,
        backgroundImage: {
          type: "ref",
          ref: PubLeafletThemeBackgroundImage.id,
        },
        wordmark: {
          type: "ref",
          ref: PubLeafletThemeWordmark.id,
        },
        pageWidth: {
          type: "integer",
          minimum: 0,
          maximum: 1600,
        },
        primary: ColorUnion,
        pageBackground: ColorUnion,
        showPageBackground: { type: "boolean", default: false },
        accentBackground: ColorUnion,
        accentText: ColorUnion,
        dark: {
          type: "ref",
          ref: "#darkTheme",
          description:
            "Colors for readers whose system is in dark mode. Without them the theme looks the same for everyone.",
        },
        headingFont: { type: "string", maxLength: 100 },
        bodyFont: { type: "string", maxLength: 100 },
      },
    },
    darkTheme: {
      type: "object",
      required: [
        "backgroundColor",
        "pageBackground",
        "primary",
        "accentBackground",
        "accentText",
      ],
      properties: {
        backgroundColor: ColorUnion,
        pageBackground: ColorUnion,
        primary: ColorUnion,
        accentBackground: ColorUnion,
        accentText: ColorUnion,
      },
    },
  },
};

export const PubLeafletGraphRecommendations: LexiconDoc = {
  lexicon: 1,
  id: "pub.leaflet.graph.recommendations",
  defs: {
    main: {
      type: "record",
      // One record per publication, keyed by the publication's rkey so
      // updates are a simple putRecord overwrite.
      key: "any",
      description:
        "Record declaring the publications a publication recommends",
      record: {
        type: "object",
        required: ["publication", "recommendations"],
        properties: {
          publication: {
            type: "string",
            format: "at-uri",
            description:
              "The publication making the recommendations; must live in the same repo as this record",
          },
          recommendations: {
            type: "array",
            description: "Publications this publication recommends",
            items: { type: "string", format: "at-uri" },
          },
        },
      },
    },
  },
};

export const PubLeafletPublicationSubscription: LexiconDoc = {
  lexicon: 1,
  id: "pub.leaflet.graph.subscription",
  defs: {
    main: {
      type: "record",
      key: "tid",
      description: "Record declaring a subscription to a publication",
      record: {
        type: "object",
        required: ["publication"],
        properties: {
          publication: { type: "string", format: "at-uri" },
        },
      },
    },
  },
};
