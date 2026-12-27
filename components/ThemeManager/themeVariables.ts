import type { Color } from "@react-stately/color";
import type { PageThemeColors, ThemeColors } from "./themeColors";
import { colorSchemeForText, compareColors } from "./themeUtils";

type Variables = Record<string, string>;

const rgb = (color: Color) => color.toString("rgb").slice("rgb(".length, -1);

// globals.css makes one of --if-light and --if-dark empty and the other
// invalid, and only an invalid variable gives way to its fallback. So the
// reader's color scheme picks the value, without any script.
function bySchemes(light: Variables, dark: Variables | undefined): Variables {
  if (!dark) return light;
  return Object.fromEntries(
    Object.entries(light).map(([name, value]) => [
      name,
      value === dark[name]
        ? value
        : `var(--if-light, ${value}) var(--if-dark, ${dark[name]})`,
    ]),
  );
}

function byContrast(accents: [Color, Color], background: string) {
  return [...accents].sort(
    (a, b) =>
      compareColors(rgb(b), background).distance -
      compareColors(rgb(a), background).distance,
  );
}

type Surface = { showPageBackground?: boolean; hasBackgroundImage?: boolean };

// With no page background and no image behind it, a page is the color of the
// leaflet.
export function visiblePageBackground(
  colors: ThemeColors,
  { showPageBackground, hasBackgroundImage }: Surface,
): Color {
  return !showPageBackground && !hasBackgroundImage
    ? colors.bgLeaflet
    : colors.bgPage;
}

function schemeVariables(colors: ThemeColors, surface: Surface): Variables {
  let { bgLeaflet, primary, accent1, accent2 } = colors;
  let bgPage = visiblePageBackground(colors, surface);

  let background = rgb(surface.showPageBackground ? bgPage : bgLeaflet);
  let text = rgb(primary);
  let [best, other] = byContrast([accent1, accent2], background);
  let bestVsText = compareColors(rgb(best), text);
  // Take the accent that stands out less from the background when the other
  // could be mistaken for the text (close to it, and not set apart by its hue).
  let accentContrast =
    bestVsText.distance < 0.15 &&
    bestVsText.chromaDiff < 0.05 &&
    compareColors(rgb(other), background).distance > 0.31
      ? other
      : best;

  // Dark colors are compressed in OKLab lightness: a dark blue accent can be a
  // small distance from black text and still be easy to tell apart by hue. So
  // links only need an underline when both are close.
  let accentVsText = compareColors(rgb(accentContrast), text);
  let similarToText =
    accentVsText.distance < 0.45 && accentVsText.chromaDiff < 0.05;

  return {
    "--bg-leaflet": rgb(bgLeaflet),
    "--bg-page": rgb(bgPage),
    "--bg-page-alpha": String(bgPage.getChannelValue("alpha")),
    "--primary": text,
    "--page-color-scheme": colorSchemeForText(text),
    "--accent-1": rgb(accent1),
    "--accent-2": rgb(accent2),
    "--accent-contrast": rgb(accentContrast),
    "--accent-1-is-contrast": accentContrast === accent1 ? "1" : "0",
    "--accent-contrast-similar-to-text": similarToText ? "1" : "0",
    "--link-underline": similarToText ? "underline" : "none",
  };
}

const pageVariables = [
  "--bg-page",
  "--bg-page-alpha",
  "--primary",
  "--page-color-scheme",
  "--accent-1",
  "--accent-2",
  "--accent-contrast",
];

export function themeVariables(
  light: ThemeColors,
  dark: ThemeColors | undefined,
  surface: Surface,
): Variables {
  let lightVariables = schemeVariables(light, surface);
  let bare = !surface.showPageBackground && !surface.hasBackgroundImage;

  return {
    ...bySchemes(lightVariables, dark && schemeVariables(dark, surface)),
    ...Object.fromEntries(
      pageVariables.map((name) => [
        name.replace("--", "--leaflet-light-"),
        lightVariables[name],
      ]),
    ),
    // Where pages have no background, the leaflet's shows through. A page that
    // doesn't switch along with the leaflet needs its own (--page-backdrop).
    "--leaflet-light-backdrop":
      bare && dark ? `rgb(${rgb(light.bgLeaflet)})` : "transparent",
    "--leaflet-dark-backdrop": bare && !dark ? "initial" : "transparent",
  };
}

type OwnColors = { [K in keyof PageThemeColors]: PageThemeColors[K] | null };

function pageSchemeVariables(
  { bgPage, primary, accent1, accent2 }: OwnColors,
  inherited: "--leaflet-" | "--leaflet-light-",
): Variables {
  let accentContrast =
    bgPage && accent1 && accent2
      ? byContrast([accent1, accent2], rgb(bgPage))[0]
      : null;
  let own: Record<string, string | null> = {
    "--bg-page": bgPage && rgb(bgPage),
    "--bg-page-alpha": bgPage && String(bgPage.getChannelValue("alpha")),
    "--primary": primary && rgb(primary),
    "--page-color-scheme": primary && colorSchemeForText(rgb(primary)),
    "--accent-1": accent1 && rgb(accent1),
    "--accent-2": accent2 && rgb(accent2),
    "--accent-contrast": accentContrast && rgb(accentContrast),
  };

  return Object.fromEntries(
    pageVariables.map((name) => [
      name,
      own[name] ?? `var(${name.replace("--", inherited)})`,
    ]),
  );
}

// A page's own colors over the theme around it. A page with any colors of its
// own keeps them in both color schemes unless it has dark ones too, so what it
// leaves out has to come from the light theme they were chosen against.
export function pageThemeVariables(
  own: OwnColors,
  dark: PageThemeColors | undefined,
): Variables {
  let isThemed = Object.values(own).some(Boolean);
  if (!isThemed && !dark) return pageSchemeVariables(own, "--leaflet-");

  let light = pageSchemeVariables(own, "--leaflet-light-");
  if (!dark) {
    return { ...light, "--page-backdrop": "var(--leaflet-light-backdrop)" };
  }

  return bySchemes(
    { ...light, "--page-backdrop": "transparent" },
    {
      ...pageSchemeVariables(dark, "--leaflet-light-"),
      "--page-backdrop": `var(--leaflet-dark-backdrop, rgb(${rgb(dark.bgPage)}))`,
    },
  );
}
