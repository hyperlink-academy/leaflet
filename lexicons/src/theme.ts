import { LexiconDoc, LexRefUnion } from "@atproto/lexicon";

export const PubLeafletThemeBackgroundImage = {
  lexicon: 1,
  id: "pub.leaflet.theme.backgroundImage",
  defs: {
    main: {
      type: "object",
      required: ["image"],
      properties: {
        image: {
          type: "blob",
          accept: ["image/*"],
          maxSize: 1000000,
        },
        width: { type: "integer" },
        repeat: { type: "boolean" },
      },
    },
  },
};
export const PubLeafletThemeWordmark = {
  lexicon: 1,
  id: "pub.leaflet.theme.wordmark",
  defs: {
    main: {
      type: "object",
      required: ["image"],
      properties: {
        image: {
          type: "blob",
          accept: ["image/*"],
          maxSize: 1000000,
        },
        width: { type: "integer" },
        aspectRatio: {
          type: "ref",
          ref: "#aspectRatio",
        },
      },
    },
    aspectRatio: {
      type: "object",
      required: ["width", "height"],
      properties: {
        width: { type: "integer" },
        height: { type: "integer" },
      },
    },
  },
};
export const PubLeafletThemeColor: LexiconDoc = {
  lexicon: 1,
  id: "pub.leaflet.theme.color",
  defs: {
    rgba: {
      type: "object",
      required: ["r", "g", "b", "a"],
      properties: {
        r: { type: "integer", maximum: 255, minimum: 0 },
        g: { type: "integer", maximum: 255, minimum: 0 },
        b: { type: "integer", maximum: 255, minimum: 0 },
        a: { type: "integer", maximum: 100, minimum: 0 },
      },
    },
    rgb: {
      type: "object",
      required: ["r", "g", "b"],
      properties: {
        r: { type: "integer", maximum: 255, minimum: 0 },
        g: { type: "integer", maximum: 255, minimum: 0 },
        b: { type: "integer", maximum: 255, minimum: 0 },
      },
    },
  },
};

export const ColorUnion: LexRefUnion = {
  type: "union",
  refs: Object.keys(PubLeafletThemeColor.defs).map(
    (key) => `${PubLeafletThemeColor.id}#${key}`,
  ),
};

export const PubLeafletThemePage: LexiconDoc = {
  lexicon: 1,
  id: "pub.leaflet.theme.page",
  defs: {
    main: {
      type: "object",
      description:
        "Colors a single page overrides. Each absent color is inherited from the document's or publication's light theme.",
      properties: {
        pageBackground: ColorUnion,
        primary: ColorUnion,
        accentBackground: ColorUnion,
        accentText: ColorUnion,
        dark: {
          type: "ref",
          ref: "#dark",
          description:
            "Colors for readers whose system is in dark mode. Without them the page looks the same for everyone, even if the document or publication has a dark theme.",
        },
      },
    },
    dark: {
      type: "object",
      required: ["pageBackground", "primary", "accentBackground", "accentText"],
      properties: {
        pageBackground: ColorUnion,
        primary: ColorUnion,
        accentBackground: ColorUnion,
        accentText: ColorUnion,
      },
    },
  },
};

export const ThemeLexicons = [
  PubLeafletThemeBackgroundImage,
  PubLeafletThemeWordmark,
  PubLeafletThemeColor,
  PubLeafletThemePage,
];
