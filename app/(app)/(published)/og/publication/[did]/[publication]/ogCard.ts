import { ogScreenshotResponse } from "src/utils/screenshotPage";


export const OG_CARD_SIZE = { width: 1400, height: 733 };

// The size the card is designed at, before scaling up to OG_CARD_SIZE.
export const OG_CARD_LAYOUT = { width: 1200, height: 630 };

// The og image for every publication page that isn't a post. Takes decoded
// route params.
export function publicationOgCardResponse(did: string, publication: string) {
  return ogScreenshotResponse(
    `/og/publication/${encodeURIComponent(did)}/${encodeURIComponent(publication)}`,
    {
      ...OG_CARD_SIZE,
      // The card measures its pub name after the theme's fonts load to pick
      // a size, so it needs scripts and a beat for the fonts to settle.
      setJavaScriptEnabled: true,
      waitForTimeout: 1000,
    },
  );
}
