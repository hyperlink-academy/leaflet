import { parseColor, type Color } from "@react-stately/color";
import type {
  PubLeafletPublication,
  PubLeafletThemeColor,
  PubLeafletThemePage,
} from "lexicons/api";
import { ColorToRGB, ColorToRGBA } from "./colorToLexicons";
import { ThemeDefaults } from "./themeUtils";

export type ThemeScheme = "light" | "dark";

export type PageThemeColors = {
  bgPage: Color;
  primary: Color;
  accent1: Color;
  accent2: Color;
};

export type ThemeColors = PageThemeColors & { bgLeaflet: Color };

export const pageColorKeys = [
  "bgPage",
  "primary",
  "accent1",
  "accent2",
] as const;

export const themeColorKeys = ["bgLeaflet", ...pageColorKeys] as const;

export const themeColorAttributes = {
  light: {
    bgLeaflet: "theme/page-background",
    bgPage: "theme/card-background",
    primary: "theme/primary",
    accent1: "theme/accent-background",
    accent2: "theme/accent-text",
  },
  dark: {
    bgLeaflet: "theme/dark-page-background",
    bgPage: "theme/dark-card-background",
    primary: "theme/dark-primary",
    accent1: "theme/dark-accent-background",
    accent2: "theme/dark-accent-text",
  },
} as const;

export function lexiconToColor(
  c:
    | PubLeafletThemeColor.Rgb
    | PubLeafletThemeColor.Rgba
    | { $type?: string }
    | undefined,
): Color | null {
  if (c?.$type === "pub.leaflet.theme.color#rgba") {
    let { r, g, b, a } = c as PubLeafletThemeColor.Rgba;
    return parseColor(`rgba(${r}, ${g}, ${b}, ${a / 100})`);
  }
  if (c?.$type === "pub.leaflet.theme.color#rgb") {
    let { r, g, b } = c as PubLeafletThemeColor.Rgb;
    return parseColor(`rgb(${r}, ${g}, ${b})`);
  }
  return null;
}

// A dark theme only counts when it is complete: filling its gaps from the
// light theme could put light text on a light background.
export function pageDarkColors(
  dark: Omit<PubLeafletThemePage.Dark, "$type"> | undefined,
): PageThemeColors | undefined {
  let bgPage = lexiconToColor(dark?.pageBackground);
  let primary = lexiconToColor(dark?.primary);
  let accent1 = lexiconToColor(dark?.accentBackground);
  let accent2 = lexiconToColor(dark?.accentText);
  if (!bgPage || !primary || !accent1 || !accent2) return;
  return { bgPage, primary, accent1, accent2 };
}

export function themeDarkColors(
  dark: PubLeafletPublication.DarkTheme | undefined,
): ThemeColors | undefined {
  let bgLeaflet = lexiconToColor(dark?.backgroundColor);
  let page = pageDarkColors(dark);
  if (!bgLeaflet || !page) return;
  return { bgLeaflet, ...page };
}

export function pageOwnColors(theme: PubLeafletThemePage.Main) {
  return {
    bgPage: lexiconToColor(theme.pageBackground),
    primary: lexiconToColor(theme.primary),
    accent1: lexiconToColor(theme.accentBackground),
    accent2: lexiconToColor(theme.accentText),
  };
}

// The theme for a whole window showing one page, by the same rules as
// pageThemeVariables. Where the page has a background, the window takes it, as
// the page's text was never meant to sit on the publication's.
export function windowColors(
  theme: ThemeColors & { dark?: ThemeColors; showPageBackground?: boolean },
  page: PubLeafletThemePage.Main | undefined,
): ThemeColors & { dark?: ThemeColors } {
  let { bgLeaflet, bgPage, primary, accent1, accent2, dark } = theme;
  let own = page && pageOwnColors(page);
  let ownDark = pageDarkColors(page?.dark);
  if (!own || (!ownDark && !Object.values(own).some(Boolean)))
    return { bgLeaflet, bgPage, primary, accent1, accent2, dark };

  let light: PageThemeColors = {
    bgPage: own.bgPage ?? bgPage,
    primary: own.primary ?? primary,
    accent1: own.accent1 ?? accent1,
    accent2: own.accent2 ?? accent2,
  };
  let behind = (colors: PageThemeColors, leaflet: Color | undefined) =>
    theme.showPageBackground || !leaflet ? colors.bgPage : leaflet;

  return {
    ...light,
    bgLeaflet: behind(light, bgLeaflet),
    dark: ownDark && {
      ...ownDark,
      bgLeaflet: behind(ownDark, dark?.bgLeaflet),
    },
  };
}

export function pageDarkToLexicon(c: PageThemeColors) {
  return {
    pageBackground: ColorToRGBA(c.bgPage),
    primary: ColorToRGB(c.primary),
    accentBackground: ColorToRGB(c.accent1),
    accentText: ColorToRGB(c.accent2),
  };
}

export function themeDarkToLexicon(c: ThemeColors) {
  return { backgroundColor: ColorToRGBA(c.bgLeaflet), ...pageDarkToLexicon(c) };
}

// The dark side of the default theme.
export const defaultDarkColors: ThemeColors = {
  bgLeaflet: parseColor(ThemeDefaults["theme/dark-page-background"]),
  bgPage: parseColor(ThemeDefaults["theme/dark-card-background"]),
  primary: parseColor(ThemeDefaults["theme/dark-primary"]),
  accent1: parseColor(ThemeDefaults["theme/dark-accent-background"]),
  accent2: parseColor(ThemeDefaults["theme/dark-accent-text"]),
};

// Where a new dark theme starts: dark neutrals with the light theme's accents.
export function startingDarkColors(light: PageThemeColors): ThemeColors {
  return {
    ...defaultDarkColors,
    accent1: light.accent1,
    accent2: light.accent2,
  };
}
