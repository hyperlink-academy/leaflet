import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { Database } from "supabase/database.types";
import { createServerClient } from "@supabase/ssr";
import { isUuid } from "src/utils/isUuid";
import {
  DEFAULT_FAVICON_COLORS,
  faviconColorsFromFacts,
  leafletFaviconResponse,
} from "src/utils/leafletFavicon";

export const revalidate = 0;
export const preferredRegion = ["sfo1"];
export const dynamic = "force-dynamic";
export const fetchCache = "default-no-store";

export const size = { width: 32, height: 32 };
export const contentType = "image/svg+xml";

let supabase = createServerClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_API_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string,
  { cookies: {} },
);
export default async function Icon(props: {
  params: Promise<{ leaflet_id: string }>;
}) {
  let leaflet_id = (await props.params).leaflet_id;
  let res = isUuid(leaflet_id)
    ? await supabase
        .from("permission_tokens")
        .select("root_entity")
        .eq("id", leaflet_id)
        .single()
    : null;
  let rootEntity = res?.data?.root_entity;
  let colors = DEFAULT_FAVICON_COLORS;
  if (rootEntity) {
    let { data } = await supabase.rpc("get_facts", { root: rootEntity });
    colors = faviconColorsFromFacts(
      (data as unknown as Fact<Attribute>[]) || [],
    );
  }

  return leafletFaviconResponse(colors, {
    // Browsers request the favicon on nearly every page load, and each miss
    // runs two DB queries. The icon only changes with the leaflet's theme, so
    // let caches hold it and pick up theme edits within the hour.
    "Cache-Control":
      "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
  });
}
