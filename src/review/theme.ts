import { resolvePublicationTheme } from "lexicons/src/normalize";
import { PubThemeDefaultsRGB } from "components/ThemeManager/themeDefaults";

type Rgb = { r: number; g: number; b: number };

const differs = (color: unknown, base: Rgb) => {
  if (!color || typeof color !== "object") return false;
  let c = color as Partial<Rgb>;
  if (typeof c.r !== "number") return false;
  return c.r !== base.r || c.g !== base.g || c.b !== base.b;
};

// What a publication's owner changed from the theme every new publication is
// created with. Every publication record carries a theme, so having one says
// nothing; changing it is a few minutes of effort a throwaway account rarely
// spends.
export function themeCustomizations(record: any): string[] {
  let theme = resolvePublicationTheme(record);
  if (!theme) return [];
  let d = PubThemeDefaultsRGB;
  let changed: string[] = [];
  if (
    differs(theme.backgroundColor, d.background) ||
    (theme.showPageBackground && differs(theme.pageBackground, d.background))
  )
    changed.push("background");
  if (differs(theme.primary, d.foreground)) changed.push("text color");
  if (
    differs(theme.accentBackground, d.accent) ||
    differs(theme.accentText, d.accentForeground)
  )
    changed.push("accent color");
  if (theme.backgroundImage) changed.push("background image");
  if (theme.wordmark) changed.push("wordmark");
  if (theme.headingFont || theme.bodyFont) changed.push("fonts");
  return changed;
}
