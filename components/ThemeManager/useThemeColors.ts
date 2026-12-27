import { useMemo } from "react";
import {
  defaultDarkColors,
  themeColorAttributes,
  type PageThemeColors,
  type ThemeColors,
} from "./themeColors";
import { useColorAttributeNullable } from "./useColorAttribute";

function useDarkPageColors(entity: string | null): PageThemeColors | undefined {
  let attributes = themeColorAttributes.dark;
  let bgPage = useColorAttributeNullable(entity, attributes.bgPage);
  let primary = useColorAttributeNullable(entity, attributes.primary);
  let accent1 = useColorAttributeNullable(entity, attributes.accent1);
  let accent2 = useColorAttributeNullable(entity, attributes.accent2);

  return useMemo(() => {
    if (!bgPage || !primary || !accent1 || !accent2) return;
    return { bgPage, primary, accent1, accent2 };
  }, [bgPage, primary, accent1, accent2]);
}

// The dark theme stored on a leaflet, or on a publication's draft.
export function useDarkThemeColors(
  entity: string | null,
): ThemeColors | undefined {
  let page = useDarkPageColors(entity);
  let bgLeaflet = useColorAttributeNullable(
    entity,
    themeColorAttributes.dark.bgLeaflet,
  );

  return useMemo(() => {
    if (!page || !bgLeaflet) return;
    return { ...page, bgLeaflet };
  }, [page, bgLeaflet]);
}

// The colors set on a single page.
export function usePageColors(entity: string | null) {
  let attributes = themeColorAttributes.light;
  let bgPage = useColorAttributeNullable(entity, attributes.bgPage);
  let primary = useColorAttributeNullable(entity, attributes.primary);
  let accent1 = useColorAttributeNullable(entity, attributes.accent1);
  let accent2 = useColorAttributeNullable(entity, attributes.accent2);
  let dark = useDarkPageColors(entity);

  return { own: { bgPage, primary, accent1, accent2 }, dark };
}

// The dark theme of the app itself, which comes from the viewer's home page.
// Until they pick colors of their own, it is the default one.
export function useHomeDarkColors(
  entity: string | null,
): ThemeColors | undefined {
  let stored = useDarkThemeColors(entity);
  let { own } = usePageColors(entity);
  let bgLeaflet = useColorAttributeNullable(
    entity,
    themeColorAttributes.light.bgLeaflet,
  );
  let isThemed = !!bgLeaflet || Object.values(own).some(Boolean);

  return stored ?? (isThemed ? undefined : defaultDarkColors);
}
