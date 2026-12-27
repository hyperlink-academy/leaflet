import { parseColor } from "@react-stately/color";
import { describe, expect, it } from "vitest";
import { pageDarkColors, type ThemeColors } from "./themeColors";
import { pageThemeVariables, themeVariables } from "./themeVariables";

const light: ThemeColors = {
  bgLeaflet: parseColor("#ffffff"),
  bgPage: parseColor("#ffffff"),
  primary: parseColor("#000000"),
  accent1: parseColor("#0000ff"),
  accent2: parseColor("#ffffff"),
};
const dark: ThemeColors = {
  ...light,
  bgLeaflet: parseColor("#000000"),
  bgPage: parseColor("#111111"),
  primary: parseColor("#ffffff"),
};
const nothing = { bgPage: null, primary: null, accent1: null, accent2: null };

describe("themeVariables", () => {
  it("leaves a theme without dark colors as plain values", () => {
    let variables = themeVariables(light, undefined, {
      showPageBackground: true,
    });
    expect(variables["--primary"]).toBe("0, 0, 0");
    expect(JSON.stringify(variables)).not.toContain("--if-");
  });

  it("holds both values where light and dark differ", () => {
    let variables = themeVariables(light, dark, { showPageBackground: true });
    expect(variables["--primary"]).toBe(
      "var(--if-light, 0, 0, 0) var(--if-dark, 255, 255, 255)",
    );
    expect(variables["--accent-1"]).toBe("0, 0, 255");
    expect(variables["--leaflet-light-primary"]).toBe("0, 0, 0");
  });

  it("gives images the color scheme of the text", () => {
    expect(themeVariables(dark, undefined, {})["--page-color-scheme"]).toBe(
      "dark",
    );
    expect(themeVariables(light, dark, {})["--page-color-scheme"]).toBe(
      "var(--if-light, light) var(--if-dark, dark)",
    );
    expect(pageThemeVariables(nothing, undefined)["--page-color-scheme"]).toBe(
      "var(--leaflet-page-color-scheme)",
    );
  });

  it("picks the contrasting accent for each scheme", () => {
    let variables = themeVariables(light, dark, { showPageBackground: true });
    expect(variables["--accent-contrast"]).toBe("0, 0, 255");

    let yellowOnDark = {
      ...dark,
      accent1: parseColor("#ffff00"),
      accent2: parseColor("#000000"),
    };
    expect(
      themeVariables(light, yellowOnDark, { showPageBackground: true })[
        "--accent-contrast"
      ],
    ).toBe("var(--if-light, 0, 0, 255) var(--if-dark, 255, 255, 0)");
  });

  it("gives a hidden page background each scheme's leaflet color", () => {
    expect(themeVariables(light, dark, {})["--bg-page"]).toBe(
      "var(--if-light, 255, 255, 255) var(--if-dark, 0, 0, 0)",
    );
  });
});

describe("pageThemeVariables", () => {
  it("follows the theme around a page with no colors", () => {
    expect(pageThemeVariables(nothing, undefined)["--primary"]).toBe(
      "var(--leaflet-primary)",
    );
  });

  it("fills in a page's missing colors from the light theme", () => {
    let variables = pageThemeVariables(
      { ...nothing, bgPage: parseColor("#ffeeee") },
      undefined,
    );
    expect(variables["--bg-page"]).toBe("255, 238, 238");
    expect(variables["--primary"]).toBe("var(--leaflet-light-primary)");
  });

  it("switches a page that has dark colors", () => {
    expect(pageThemeVariables(light, dark)["--primary"]).toBe(
      "var(--if-light, 0, 0, 0) var(--if-dark, 255, 255, 255)",
    );
  });

  it("keeps a page with one theme on the light background", () => {
    expect(pageThemeVariables(light, undefined)["--page-backdrop"]).toBe(
      "var(--leaflet-light-backdrop)",
    );
    expect(themeVariables(light, dark, {})["--leaflet-light-backdrop"]).toBe(
      "rgb(255, 255, 255)",
    );
  });

  it("gives a dark page its own background where the leaflet has none", () => {
    expect(pageThemeVariables(light, dark)["--page-backdrop"]).toBe(
      "var(--if-light, transparent) var(--if-dark, var(--leaflet-dark-backdrop, rgb(17, 17, 17)))",
    );
    expect(
      themeVariables(light, undefined, {})["--leaflet-dark-backdrop"],
    ).toBe("initial");
    expect(themeVariables(light, dark, {})["--leaflet-dark-backdrop"]).toBe(
      "transparent",
    );
  });
});

it("ignores incomplete dark colors", () => {
  let rgb = { $type: "pub.leaflet.theme.color#rgb" as const, r: 0, g: 0, b: 0 };
  let complete = {
    pageBackground: rgb,
    primary: rgb,
    accentBackground: rgb,
    accentText: rgb,
  };
  expect(pageDarkColors(complete)).toBeDefined();
  expect(
    pageDarkColors({ ...complete, primary: { $type: "other.color" } }),
  ).toBeUndefined();
});
