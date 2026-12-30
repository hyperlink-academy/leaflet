import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "supabase/database.types";
import { parseStandardSitePostInput } from "components/Blocks/StandardSitePostBlock/parseStandardSitePostInput";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { postPathFromUrl, resolvePublicationPost } from "src/utils/postPaths";
import { publicationNameOrUriFilter } from "src/utils/uriHelpers";
import { publicationUriForHost } from "src/utils/publicationForHost";

/**
 * Resolve a URL or AT URI to a standard-site-post AT URI by checking our DB.
 * Handles at:// URIs, leaflet.pub patterns synchronously, and custom-domain
 * URLs via DB lookup against the publications + documents tables.
 */
export async function resolveStandardSitePostUrl(
  input: string,
  supabase: SupabaseClient<Database>,
): Promise<string | null> {
  const direct = parseStandardSitePostInput(input);
  if (direct) {
    const { data } = await supabase
      .from("documents")
      .select("uri")
      .eq("uri", direct)
      .maybeSingle();
    if (data) return data.uri;
  }

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.pathname.startsWith("/lish/"))
    return resolveLeafletPostUrl(url, supabase);
  if (direct) return null;
  const origin = `${url.protocol}//${url.host}`;
  const requestedPath = postPathFromUrl(url.pathname).replace(/\/$/, "") || "/";
  const requestedUrl = origin + (requestedPath === "/" ? "" : requestedPath);

  // Publications can live at a sub-path (e.g. https://example.com/blog), so we
  // can't match the origin exactly. Prefix-match on the host to gather every
  // publication that could own this URL, then filter to the one whose url is
  // the longest prefix of the requested URL. Supports both
  // pub.leaflet.publication (base_path) and site.standard.publication (url).
  // Descending uri order prefers site.standard.publication over
  // pub.leaflet.publication when base paths are equally specific.
  const [{ data: publications }, hostPubUri] = await Promise.all([
    supabase
      .from("publications")
      .select("uri, record")
      .or(
        [
          `record->>base_path.like.${url.host}*`,
          `record->>url.like.${origin}*`,
        ].join(","),
      )
      .order("uri", { ascending: false }),
    requestedPath === "/" ? null : publicationUriForHost(url.host, supabase),
  ]);

  // Pick the publication whose url is the longest prefix of the requested URL,
  // and compute the document path relative to that publication's base path.
  let best: { uri: string; path: string; urlLength: number } | null = null;
  for (const pub of publications || []) {
    const normalized = normalizePublicationRecord(pub.record);
    if (!normalized?.url) continue;
    const pubUrl = normalized.url.replace(/\/$/, "");
    if (requestedUrl !== pubUrl && !requestedUrl.startsWith(`${pubUrl}/`))
      continue;
    const basePath = new URL(pubUrl).pathname.replace(/\/$/, "");
    const relative = requestedPath.slice(basePath.length) || "/";
    const path = relative.startsWith("/") ? relative : `/${relative}`;
    if (!best || pubUrl.length > best.urlLength)
      best = { uri: pub.uri, path, urlLength: pubUrl.length };
  }

  const candidates: { uri: string; path: string }[] = [];
  if (best) candidates.push({ uri: best.uri, path: best.path });
  if (hostPubUri && hostPubUri !== best?.uri)
    candidates.push({ uri: hostPubUri, path: requestedPath });

  const docs = await Promise.all(
    candidates.map((c) => resolvePublicationPost(supabase, c.uri, c.path)),
  );
  return docs.find((doc) => doc !== null) ?? null;
}

// https://leaflet.pub/lish/{did}/{publication}/{path}, where the publication is
// its name or rkey.
async function resolveLeafletPostUrl(
  url: URL,
  supabase: SupabaseClient<Database>,
): Promise<string | null> {
  const [, did, name, path] =
    postPathFromUrl(url.pathname).match(
      /^\/lish\/(did:[^/]+)\/([^/]+)\/(.+)$/,
    ) ?? [];
  if (!did) return null;
  const { data } = await supabase
    .from("publications")
    .select("uri")
    .eq("identity_did", did)
    .or(publicationNameOrUriFilter(did, name))
    .order("uri", { ascending: false })
    .limit(1);
  return data?.[0] ? resolvePublicationPost(supabase, data[0].uri, path) : null;
}
