import { NextRequest } from "next/server";
import { IdResolver } from "@atproto/identity";
import { supabaseServerClient } from "supabase/serverClient";
import sharp from "sharp";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { resolvePublicationFilter } from "src/utils/resolvePublicationFilter";
import {
  DEFAULT_FAVICON_COLORS,
  faviconColorsFromPubTheme,
  leafletFaviconResponse,
} from "src/utils/leafletFavicon";

let idResolver = new IdResolver();

export const dynamic = "force-dynamic";

// The route is dynamic (it proxies a PDS blob), so caching happens entirely
// via response headers. The no-icon fallback (the Leaflet leaf in the
// publication's theme colors) gets the same CDN lifetime as a rendered icon — every view of an icon-less publication hits
// this route otherwise, and each miss costs a Supabase query plus a DID
// resolution.
const CACHE_HEADERS = {
  "CDN-Cache-Control": "s-maxage=86400, stale-while-revalidate=86400",
  "Cache-Control":
    "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
};

export async function GET(
  _request: NextRequest,
  props: { params: Promise<{ did: string; publication: string }> },
) {
  const params = await props.params;
  let fallbackColors = DEFAULT_FAVICON_COLORS;
  try {
    let did = decodeURIComponent(params.did);
    let publication_name = decodeURIComponent(params.publication);
    let { data: publications } = await supabaseServerClient
      .from("publications")
      .select("record")
      .eq("identity_did", did)
      .or(await resolvePublicationFilter(did, publication_name))
      .order("uri", { ascending: false })
      .limit(1);
    let publication = publications?.[0];

    const record = normalizePublicationRecord(publication?.record);
    fallbackColors = faviconColorsFromPubTheme(record?.theme);
    if (!record?.icon)
      return leafletFaviconResponse(fallbackColors, CACHE_HEADERS);

    let identity = await idResolver.did.resolve(did);
    let service = identity?.service?.find((f) => f.id === "#atproto_pds");
    if (!service) return leafletFaviconResponse(fallbackColors, CACHE_HEADERS);
    let cid = (record.icon.ref as unknown as { $link: string })["$link"];
    const response = await fetch(
      `${service.serviceEndpoint}/xrpc/com.atproto.sync.getBlob?did=${did}&cid=${cid}`,
    );
    let blob = await response.blob();
    let resizedImage = await sharp(await blob.arrayBuffer())
      .resize({ width: 32, height: 32 })
      .png()
      .toBuffer();
    return new Response(new Uint8Array(resizedImage), {
      headers: { "Content-Type": "image/png", ...CACHE_HEADERS },
    });
  } catch (e) {
    console.log(e);
    // Errors are likely transient (PDS fetch failures), so cache the fallback
    // only briefly instead of pinning a broken icon for a day.
    return leafletFaviconResponse(fallbackColors, {
      "Cache-Control": "public, max-age=60, s-maxage=300",
    });
  }
}
