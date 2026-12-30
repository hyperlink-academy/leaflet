import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "supabase/database.types";
import { AtUri } from "@atproto/syntax";
import { ids } from "lexicons/api/lexicons";

/**
 * Finds the post published at `path` within a publication. A path claimed in
 * post_paths always belongs to the post that claimed it, whatever other
 * records say; an unclaimed one belongs to whichever document's record carries
 * it. Scoped to the publication's own rows, so a miss costs the same as a hit.
 */
export async function findPostByPath(
  supabase: SupabaseClient<Database>,
  publicationUri: string,
  rawPath: string,
): Promise<string | null> {
  const path = "/" + rawPath.replace(/^\/+|\/+$/g, "");
  if (path === "/") return null;
  const [{ data: claim }, { data: rows }] = await Promise.all([
    supabase
      .from("post_paths")
      .select("document")
      .eq("publication", publicationUri)
      .eq("path", path)
      .maybeSingle(),
    supabase
      .from("documents_in_publications")
      .select("document, documents!inner(uri)")
      .eq("publication", publicationUri)
      // Other clients can store a path without its leading slash, or with a
      // trailing one.
      .in("documents.data->>path", [
        path,
        path.slice(1),
        `${path}/`,
        `${path.slice(1)}/`,
      ]),
  ]);
  if (claim?.document) return claim.document;

  // An unclaimed path can legally appear on more than one document; the newest
  // uri wins.
  return (rows ?? []).reduce<string | null>(
    (max, row) => (!max || row.document > max ? row.document : max),
    null,
  );
}

/**
 * Finds the post a URL path points at within a publication: by path, else by
 * record key, since every post also answers at its ID.
 */
export async function resolvePublicationPost(
  supabase: SupabaseClient<Database>,
  publicationUri: string,
  path: string,
): Promise<string | null> {
  const byPath = await findPostByPath(supabase, publicationUri, path);
  if (byPath) return byPath;

  const rkey = path.replace(/^\/+|\/+$/g, "");
  if (!isValidRkey(rkey)) return null;
  const did = new AtUri(publicationUri).host;
  const { data } = await supabase
    .from("documents_in_publications")
    .select("document")
    .eq("publication", publicationUri)
    .in(
      "document",
      [ids.SiteStandardDocument, ids.PubLeafletDocument].map((collection) =>
        AtUri.make(did, collection, rkey).toString(),
      ),
    );
  return (
    (data ?? [])
      .map((row) => row.document)
      .sort()
      .at(-1) ?? null
  );
}

// Paths come straight from URLs, and most strings aren't record keys.
function isValidRkey(value: string) {
  return /^(?!\.\.?$)[A-Za-z0-9._:~-]{1,512}$/.test(value);
}

/** Every path a post has claimed, including ones it no longer uses. */
export async function getClaimedPaths(
  supabase: SupabaseClient<Database>,
  documentUri: string,
): Promise<string[]> {
  const { data } = await supabase
    .from("post_paths")
    .select("path")
    .eq("document", documentUri);
  return (data ?? []).map((row) => row.path);
}

/**
 * The path of a post URL within its publication, decoded and without the
 * quote suffix: "/my-post/l-quote/0_1-0_5" is "/my-post".
 */
export function postPathFromUrl(pathname: string): string {
  const path = pathname.split("/l-quote/")[0];
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
