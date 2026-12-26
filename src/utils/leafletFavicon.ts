import { ThemeDefaults } from "components/ThemeManager/themeUtils";
import { PubThemeDefaults } from "components/ThemeManager/themeDefaults";
import type { PubLeafletPublication } from "lexicons/api";
import { parseHSBToRGB } from "src/utils/parseHSB";
import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";

const OUTLINE_PATH =
  "M6.19354 43.7615C4.02326 47.9529 2.3971 50.6787 0.825968 54.5903C-0.40065 57.6442 1.08066 61.1142 4.13453 62.3408C7.18841 63.5675 10.6584 62.0862 11.8851 59.0323C12.1956 58.2591 12.4949 57.4976 12.784 56.7619L12.7867 56.755C13.8877 53.9534 14.8372 51.5562 15.9859 49.3971C17.2796 49.3269 18.7589 49.3161 20.4268 49.3067L20.6365 49.3056C23.6784 49.2888 27.3433 49.2687 30.5036 48.629C33.6657 47.989 37.5791 46.476 39.3089 42.4233C39.7772 41.3263 40.2521 39.7069 39.8363 38.0619C39.9611 38.0618 40.0889 38.0618 40.2201 38.0618C40.2903 38.0618 40.3619 38.0618 40.4348 38.0619C42.1036 38.063 44.452 38.0645 46.5513 37.4934C49.0009 36.8271 51.5766 35.2492 52.7066 31.9254C53.115 30.7244 53.1906 29.4632 52.8381 28.2712C52.9461 28.2521 53.0569 28.2327 53.1706 28.2127C53.2252 28.2032 53.2807 28.1935 53.3369 28.1837C54.7713 27.933 56.6912 27.5974 58.3315 26.9838C59.9271 26.3869 62.5489 25.0534 63.3345 21.9971C63.7822 20.2552 63.7353 18.411 62.7294 16.7456C62.3111 16.0531 61.779 15.5078 61.3069 15.1057C61.7466 14.5555 62.3058 13.79 62.6909 12.9455C63.3591 11.4803 63.7036 9.32754 62.3369 7.22123C60.7856 4.83067 58.1256 4.41306 56.8098 4.30487C55.4415 4.19236 53.9707 4.31254 52.9137 4.40806C52.7702 4.05645 52.5725 3.68669 52.2993 3.32178C50.832 1.36219 48.5559 1.19749 47.2748 1.23194C44.6865 1.30155 42.6621 2.45002 41.1987 3.64119C40.4307 4.26635 38.6031 6.82233 38.0052 7.48715C38.0052 5.10325 35.7086 3.89003 34.0939 3.64119C30.959 3.15806 29.0173 5.17673 27.2122 7.48715C24.962 10.3672 23.22 14.0741 21.1617 16.8593C20.4523 16.3978 19.6125 15.3179 18.2694 15.3803C16.0564 15.4831 14.5863 16.9832 13.6351 18.0097C11.9797 19.796 10.9264 23.0413 10.2095 25.4575C9.43004 28.9535 8.89843 30.4276 8.26688 34.2604C7.8913 36.5398 7.70089 38.3385 7.70089 40.8839C7.27002 41.7282 6.77687 42.635 6.19354 43.7615Z";

const FILL_PATH =
  "M18.9944 18.4871C19.6421 19.0561 20.4012 19.7231 22.0388 19.1533C23.1095 18.7808 24.4933 16.3538 26.0373 13.6458C28.2942 9.68748 30.8934 5.12877 33.3576 5.50855C36.3301 5.96665 36.1471 7.6122 36.0064 8.87787C35.9077 9.76563 35.8298 10.4665 36.8761 10.4396C37.9419 10.4122 38.9792 9.15957 40.1829 7.70596C41.8456 5.69807 43.826 3.30666 46.6379 3.23104C48.6204 3.17772 48.5891 4.03205 48.5574 4.89842C48.5371 5.45219 48.5166 6.01088 49.0218 6.34062C49.5194 6.66547 50.7707 6.55195 52.2092 6.42146C54.5154 6.21226 57.3027 5.95942 58.2369 7.39914C59.0583 8.66485 58.0119 9.92284 57.0089 11.1286C56.1594 12.1499 55.341 13.1337 55.7152 14.0531C56.0204 14.8031 56.647 15.2257 57.2613 15.64C58.2659 16.3175 59.2375 16.9727 58.7159 19.0019C58.1644 21.1475 54.8463 21.7286 51.7361 22.2733C49.1306 22.7296 46.6709 23.1603 46.106 24.4639C45.7516 25.2816 46.3394 25.6623 46.9979 26.0889C47.7849 26.5986 48.673 27.1739 48.1751 28.6384C47.011 32.0622 43.1238 32.0622 39.4756 32.0623C36.3442 32.0623 33.3888 32.0624 32.4827 34.2275C31.9596 35.4776 32.7514 35.6982 33.6201 35.9404C34.6836 36.2368 35.8623 36.5653 34.8856 38.8535C33.0165 43.2324 26.0434 43.2715 19.6599 43.3073C17.3193 43.3205 15.058 43.3332 13.1567 43.5592C12.9396 43.585 12.7471 43.7095 12.6334 43.8962C10.8838 46.767 9.64296 49.9245 8.31937 53.2926C8.0286 54.0325 7.73384 54.7825 7.42881 55.542C7.02558 56.5459 5.88485 57.0328 4.88093 56.6296C3.877 56.2264 3.39005 55.0857 3.79328 54.0817C5.29513 50.3426 7.02775 46.9042 8.92229 43.7479C12.0142 38.0542 18.109 31.0686 24.5542 25.8207C30.2889 21.0461 35.7654 17.4724 42.1392 14.7607C42.9371 14.4212 42.7002 13.4882 41.8673 13.7289C36.2143 15.3625 31.2171 18.6029 26.0373 21.8684C20.4035 25.4201 15.6824 30.2231 12.7771 33.7151C12.2649 34.3308 11.1447 33.8245 11.306 33.04C12.5677 26.9025 13.87 21.27 15.7789 19.2101C17.5913 17.2543 18.2114 17.7992 18.9944 18.4871Z";

export type LeafletFaviconColors = { outline: string; fill: string };

// The brand-green leaf, used wherever there's no customized theme to follow.
export const DEFAULT_FAVICON_COLORS: LeafletFaviconColors = {
  outline: "#639431",
  fill: "#D9EA72",
};

// app/icon.svg and public/favicon.ico are static renders of this with
// DEFAULT_FAVICON_COLORS; regenerate them if the leaf or defaults change.
export function leafletFaviconSvg(
  colors: LeafletFaviconColors = DEFAULT_FAVICON_COLORS,
) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 64 64" fill="none"><path fill-rule="evenodd" clip-rule="evenodd" d="${OUTLINE_PATH}" fill="${colors.outline}"/><path fill-rule="evenodd" clip-rule="evenodd" d="${FILL_PATH}" fill="${colors.fill}"/></svg>`;
}

export function leafletFaviconResponse(
  colors: LeafletFaviconColors,
  headers: Record<string, string> = {},
) {
  return new Response(leafletFaviconSvg(colors), {
    headers: { "Content-Type": "image/svg+xml", ...headers },
  });
}

export function faviconColorsFromFacts(
  facts: Fact<Attribute>[],
): LeafletFaviconColors {
  let color = (attribute: "theme/card-background" | "theme/primary") => {
    let fact = facts.find((f) => f.attribute === attribute) as
      | Fact<typeof attribute>
      | undefined;
    return fact ? parseHSBToRGB(`hsba(${fact.data.value})`) : undefined;
  };
  let outline = color("theme/card-background");
  let fill = color("theme/primary");
  if (!outline && !fill) return DEFAULT_FAVICON_COLORS;
  // A partially customized theme still renders its unset colors with the
  // theme defaults, so the icon should match those rather than the green.
  return {
    outline: outline ?? ThemeDefaults["theme/card-background"],
    fill: fill ?? ThemeDefaults["theme/primary"],
  };
}

type LexColor = { r: number; g: number; b: number };
let lexColorToRGB = (c: unknown) =>
  c && typeof c === "object" && "r" in c
    ? `rgb(${(c as LexColor).r}, ${(c as LexColor).g}, ${(c as LexColor).b})`
    : undefined;

// The outline sits on whatever surface the publication shows behind its text.
export function faviconColorsFromPubTheme(
  theme: PubLeafletPublication.Theme | undefined,
): LeafletFaviconColors {
  let outline =
    (theme?.showPageBackground && lexColorToRGB(theme.pageBackground)) ||
    lexColorToRGB(theme?.backgroundColor);
  let fill = lexColorToRGB(theme?.primary);
  if (!outline && !fill) return DEFAULT_FAVICON_COLORS;
  return {
    outline: outline ?? PubThemeDefaults.backgroundColor,
    fill: fill ?? PubThemeDefaults.primary,
  };
}
