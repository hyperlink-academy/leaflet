import { useState } from "react";
import type { Color } from "react-aria-components";
import { useEntity, useReplicache } from "src/replicache";
import {
  pageColorKeys,
  startingDarkColors,
  themeColorAttributes,
  themeColorKeys,
  type PageThemeColors,
  type ThemeColors,
  type ThemeScheme,
} from "./themeColors";
import {
  useDarkThemeColors,
  useHomeDarkColors,
  usePageColors,
} from "./useThemeColors";
import { colorToString, useColorAttribute } from "./useColorAttribute";
import { visiblePageBackground } from "./themeVariables";

// Which side of a theme is being edited, and whether it has a dark one.
export type ThemeSchemeState = {
  scheme: ThemeScheme;
  setScheme: (scheme: ThemeScheme) => void;
  hasDark: boolean;
  addDark: () => void;
  // Absent when there is no dark theme here to remove.
  removeDark?: () => void;
};

export type ThemeEditor<Colors extends PageThemeColors> = ThemeSchemeState & {
  colors: Colors;
  setColor: (key: keyof Colors) => (color: Color) => void;
};

// Editing starts on the side that is on screen.
function useScheme(hasDark: boolean) {
  return useState<ThemeScheme>(() =>
    hasDark &&
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light",
  );
}

function useLightThemeColors(entity: string): ThemeColors {
  let attributes = themeColorAttributes.light;
  return {
    bgLeaflet: useColorAttribute(entity, attributes.bgLeaflet),
    bgPage: useColorAttribute(entity, attributes.bgPage),
    primary: useColorAttribute(entity, attributes.primary),
    accent1: useColorAttribute(entity, attributes.accent1),
    accent2: useColorAttribute(entity, attributes.accent2),
  };
}

function useWriteColors(entity: string) {
  let { rep, undoManager } = useReplicache();

  let write = async (scheme: ThemeScheme, colors: Partial<ThemeColors>) => {
    for (let key of themeColorKeys) {
      let color = colors[key];
      if (!color) continue;
      await rep?.mutate.assertFact({
        entity,
        attribute: themeColorAttributes[scheme][key],
        data: { type: "color", value: colorToString(color, "hsba") },
      });
    }
  };

  return {
    // Everything written in one call undoes as one step.
    write: (sides: { [scheme in ThemeScheme]?: Partial<ThemeColors> }) =>
      undoManager.withUndoGroup(async () => {
        await write("light", sides.light ?? {});
        await write("dark", sides.dark ?? {});
      }),
    removeDark: () => {
      rep?.mutate.retractAttribute({
        entity,
        attribute: Object.values(themeColorAttributes.dark),
      });
    },
  };
}

// Edits the theme stored on a leaflet, or on a publication's draft.
export function useLeafletThemeEditor(
  entity: string,
): ThemeEditor<ThemeColors> & {
  setColors: (colors: Partial<ThemeColors>) => Promise<void>;
} {
  let light = useLightThemeColors(entity);
  let dark = useDarkThemeColors(entity);
  let [scheme, setScheme] = useScheme(!!dark);
  let { write, removeDark } = useWriteColors(entity);
  let setColors = (colors: Partial<ThemeColors>) => write({ [scheme]: colors });

  return {
    scheme,
    setScheme,
    hasDark: !!dark,
    addDark: () => write({ dark: startingDarkColors(light) }),
    removeDark: dark && removeDark,
    colors: (scheme === "dark" && dark) || light,
    setColor: (key) => (color) => setColors({ [key]: color }),
    setColors,
  };
}

// Edits the theme of the app, on the viewer's home page. Its default has a dark
// side, which the first change has to store: only an untouched theme gets it.
export function useHomeThemeEditor(entity: string): ThemeEditor<ThemeColors> {
  let light = useLightThemeColors(entity);
  let dark = useHomeDarkColors(entity);
  let isDarkStored = !!useDarkThemeColors(entity);
  let [scheme, setScheme] = useScheme(!!dark);
  let { write, removeDark } = useWriteColors(entity);
  let unstored = isDarkStored ? undefined : dark;

  return {
    scheme,
    setScheme,
    hasDark: !!dark,
    addDark: () => write({ dark: startingDarkColors(light) }),
    removeDark:
      dark &&
      (async () => {
        await write({ light });
        removeDark();
      }),
    colors: (scheme === "dark" && dark) || light,
    setColor: (key) => (color) =>
      write(
        scheme === "dark"
          ? { dark: { ...unstored, [key]: color } }
          : { light: { [key]: color }, dark: unstored },
      ),
  };
}

// Edits the colors of a single page. The first change copies in all of the
// leaflet's colors, so the page keeps the combination its author saw.
export function usePageThemeEditor(
  entity: string,
): ThemeEditor<PageThemeColors> {
  let { rootEntity } = useReplicache();
  let { own, dark: ownDark } = usePageColors(entity);
  let rootLight = useLightThemeColors(rootEntity);
  let rootDark = useDarkThemeColors(rootEntity);
  let surface = {
    showPageBackground: !useEntity(rootEntity, "theme/card-border-hidden")?.data
      .value,
    hasBackgroundImage: !!useEntity(rootEntity, "theme/background-image"),
  };
  let { write, removeDark } = useWriteColors(entity);

  let inherited = (root: ThemeColors): PageThemeColors => ({
    bgPage: visiblePageBackground(root, surface),
    primary: root.primary,
    accent1: root.accent1,
    accent2: root.accent2,
  });
  let isThemed = pageColorKeys.some((key) => own[key]);
  let inheritedLight = inherited(rootLight);
  let light: PageThemeColors = {
    bgPage: own.bgPage ?? inheritedLight.bgPage,
    primary: own.primary ?? inheritedLight.primary,
    accent1: own.accent1 ?? inheritedLight.accent1,
    accent2: own.accent2 ?? inheritedLight.accent2,
  };
  let dark =
    ownDark ?? (!isThemed && rootDark ? inherited(rootDark) : undefined);
  let [scheme, setScheme] = useScheme(!!dark);

  let missing: { light?: PageThemeColors; dark?: PageThemeColors } = {
    light: pageColorKeys.every((key) => own[key]) ? undefined : light,
    dark: ownDark ? undefined : dark,
  };

  return {
    scheme,
    setScheme,
    hasDark: !!dark,
    addDark: () => {
      let { bgLeaflet: _, ...starting } = startingDarkColors(light);
      write({
        light: missing.light,
        dark: rootDark ? inherited(rootDark) : starting,
      });
    },
    removeDark: ownDark && removeDark,
    colors: (scheme === "dark" && dark) || light,
    setColor: (key) => (color) =>
      write({ ...missing, [scheme]: { ...missing[scheme], [key]: color } }),
  };
}
