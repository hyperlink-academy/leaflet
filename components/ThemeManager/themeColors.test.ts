import { parseColor } from "@react-stately/color";
import { describe, expect, it } from "vitest";
import {
  pageDarkToLexicon,
  windowColors,
  type ThemeColors,
} from "./themeColors";

const colors = (background: string, text: string): ThemeColors => ({
  bgLeaflet: parseColor(background),
  bgPage: parseColor(background),
  primary: parseColor(text),
  accent1: parseColor("#0000ff"),
  accent2: parseColor("#ffffff"),
});
const theme = {
  ...colors("#ffffff", "#000000"),
  dark: colors("#000000", "#ffffff"),
};
const amber = pageDarkToLexicon(colors("#fef3c7", "#78350f"));
const green = pageDarkToLexicon(colors("#052e16", "#dcfce7"));
const hex = (c: ThemeColors | undefined) =>
  c && [c.bgLeaflet, c.bgPage, c.primary].map((v) => v.toString("hex"));

describe("windowColors", () => {
  it("follows the publication when the page has no colors", () => {
    expect(windowColors(theme, undefined)).toEqual(theme);
    expect(windowColors(theme, {})).toEqual(theme);
  });

  it("keeps a page's only theme in both color schemes", () => {
    let result = windowColors(theme, amber);
    expect(hex(result)).toEqual(["#FFFFFF", "#FEF3C7", "#78350F"]);
    expect(result.dark).toBeUndefined();
  });

  it("fills a page's gaps from the light theme", () => {
    let result = windowColors(theme, { pageBackground: amber.pageBackground });
    expect(hex(result)).toEqual(["#FFFFFF", "#FEF3C7", "#000000"]);
    expect(result.dark).toBeUndefined();
  });

  it("uses a page's own dark theme", () => {
    let page = { ...amber, dark: green };
    expect(hex(windowColors(theme, page).dark)).toEqual([
      "#000000",
      "#052E16",
      "#DCFCE7",
    ]);
    let lightOnly = { ...theme, dark: undefined };
    expect(hex(windowColors(lightOnly, page).dark)?.[0]).toBe("#052E16");
  });

  it("puts the page's background behind everything when it shows one", () => {
    let shown = { ...theme, showPageBackground: true };
    let result = windowColors(shown, { ...amber, dark: green });
    expect(hex(result)?.[0]).toBe("#FEF3C7");
    expect(hex(result.dark)?.[0]).toBe("#052E16");
  });
});
