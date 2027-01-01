import { expect, it } from "vitest";
import { scanIndexLocal } from "src/replicache/utils";
import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { darkPageFromFacts, darkThemeFromFacts } from "./darkThemeFromFacts";
import { themeDarkToLexicon } from "./themeColors";
import { themeFacts } from "./themeFacts";

const rgb = (r: number, g: number, b: number) => ({
  $type: "pub.leaflet.theme.color#rgb" as const,
  r,
  g,
  b,
});
const rgba = "pub.leaflet.theme.color#rgba" as const;
const dark = {
  backgroundColor: { ...rgb(3, 7, 18), $type: rgba, a: 100 },
  pageBackground: { ...rgb(30, 40, 50), $type: rgba, a: 50 },
  primary: rgb(238, 239, 242),
  accentBackground: rgb(167, 139, 250),
  accentText: rgb(0, 0, 0),
};

function seeded(theme: Parameters<typeof themeFacts>[0]) {
  return themeFacts(theme, "did:plc:test").map(
    (f, i) =>
      ({ id: String(i), entity: "root", ...f }) as unknown as Fact<Attribute>,
  );
}

it("round-trips a dark theme through a draft", () => {
  let scan = scanIndexLocal(seeded({ showPageBackground: false, dark }));
  let colors = darkThemeFromFacts(scan, "root");
  expect(colors && themeDarkToLexicon(colors)).toEqual(dark);
});

it("seeds no dark colors for a theme without them", () => {
  expect(
    seeded({ showPageBackground: false }).filter((f) =>
      f.attribute.startsWith("theme/dark-"),
    ),
  ).toEqual([]);
});

it("publishes dark colors only when all of them are set", () => {
  let facts = seeded({ showPageBackground: false, dark }).filter(
    (f) => f.attribute !== "theme/dark-primary",
  );
  expect(darkPageFromFacts(scanIndexLocal(facts), "root")).toBeUndefined();
});
