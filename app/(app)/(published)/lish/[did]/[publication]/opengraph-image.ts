import {
  OG_CARD_SIZE,
  publicationOgCardResponse,
} from "app/(app)/(published)/og/publication/[did]/[publication]/ogCard";

// OG content is effectively immutable post-publish, and each regeneration is a
// multi-second remote-browser render billed for its full wall time — unfurl
// bots re-fetch these constantly.
export const revalidate = 86400;

export async function generateStaticParams() {
  return [];
}

export const size = OG_CARD_SIZE;
export const contentType = "image/png";
export const alt = "This publication's name and logo";

export default async function OpenGraphImage(props: {
  params: Promise<{ publication: string; did: string }>;
}) {
  let params = await props.params;
  return publicationOgCardResponse(
    decodeURIComponent(params.did),
    decodeURIComponent(params.publication),
  );
}
