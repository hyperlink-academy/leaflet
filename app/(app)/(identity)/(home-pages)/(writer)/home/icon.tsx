import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { Database } from "supabase/database.types";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import {
  DEFAULT_FAVICON_COLORS,
  faviconColorsFromFacts,
  leafletFaviconResponse,
} from "src/utils/leafletFavicon";

export const revalidate = 0;
export const preferredRegion = ["sfo1"];
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const size = { width: 32, height: 32 };
export const contentType = "image/svg+xml";

let supabase = createServerClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_API_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string,
  { cookies: {} },
);
export default async function Icon() {
  let cookieStore = await cookies();
  let identity = cookieStore.get("identity");
  let rootEntity: string | null = null;
  if (identity) {
    let res = await supabase
      .from("identities")
      .select(`permission_tokens!identities_home_page_fkey(root_entity)`)
      .eq("id", identity.value)
      .single();
    rootEntity = res.data?.permission_tokens?.root_entity || null;
  }
  let colors = DEFAULT_FAVICON_COLORS;
  if (rootEntity) {
    let { data } = await supabase.rpc("get_facts", { root: rootEntity });
    colors = faviconColorsFromFacts(
      (data as unknown as Fact<Attribute>[]) || [],
    );
  }

  return leafletFaviconResponse(colors, { "Cache-Control": "no-cache" });
}
