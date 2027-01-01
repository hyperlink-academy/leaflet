import { parseColor } from "@react-stately/color";
import type { scanIndexLocal } from "src/replicache/utils";
import {
  themeColorAttributes,
  type PageThemeColors,
  type ThemeColors,
} from "./themeColors";

type Scan = ReturnType<typeof scanIndexLocal>;

const attributes = themeColorAttributes.dark;

function darkColor(
  scan: Scan,
  entity: string,
  attribute: (typeof attributes)[keyof typeof attributes],
) {
  let value = scan.eav(entity, attribute)[0]?.data.value;
  return value ? parseColor(`hsba(${value})`) : undefined;
}

export function darkPageFromFacts(
  scan: Scan,
  entity: string,
): PageThemeColors | undefined {
  let bgPage = darkColor(scan, entity, attributes.bgPage);
  let primary = darkColor(scan, entity, attributes.primary);
  let accent1 = darkColor(scan, entity, attributes.accent1);
  let accent2 = darkColor(scan, entity, attributes.accent2);
  if (!bgPage || !primary || !accent1 || !accent2) return;
  return { bgPage, primary, accent1, accent2 };
}

export function darkThemeFromFacts(
  scan: Scan,
  entity: string,
): ThemeColors | undefined {
  let bgLeaflet = darkColor(scan, entity, attributes.bgLeaflet);
  let page = darkPageFromFacts(scan, entity);
  if (!bgLeaflet || !page) return;
  return { bgLeaflet, ...page };
}
