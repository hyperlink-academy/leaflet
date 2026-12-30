import { AtUri } from "@atproto/syntax";
import { ids } from "lexicons/api/lexicons";

// URL segments reach these helpers as candidate rkeys, but can also be names or
// custom paths that no record key could hold.
const RECORD_KEY = /^(?!\.$|\.\.$)[A-Za-z0-9._:~-]{1,512}$/;

/**
 * Both URIs a document may be stored under, the site.standard one first. Empty
 * when `rkey` isn't a valid record key.
 */
export function documentUriVariants(did: string, rkey: string): string[] {
  if (!RECORD_KEY.test(rkey)) return [];
  return [
    AtUri.make(did, ids.SiteStandardDocument, rkey).toString(),
    AtUri.make(did, ids.PubLeafletDocument, rkey).toString(),
  ];
}

/**
 * Returns an OR filter string for Supabase queries to match either namespace URI.
 * Used for querying documents that may be stored under either pub.leaflet.document
 * or site.standard.document namespaces.
 */
export function documentUriFilter(did: string, rkey: string): string {
  const uris = documentUriVariants(did, rkey);
  // `uri` is never null, so this matches nothing.
  if (uris.length === 0) return "uri.is.null";
  return uris.map((uri) => `uri.eq.${uri}`).join(",");
}

/**
 * Returns an OR filter string for Supabase queries to match either namespace URI.
 * Used for querying publications that may be stored under either pub.leaflet.publication
 * or site.standard.publication namespaces.
 */
export function publicationUriFilter(did: string, rkey: string): string {
  const standard = AtUri.make(
    did,
    ids.SiteStandardPublication,
    rkey,
  ).toString();
  const legacy = AtUri.make(did, ids.PubLeafletPublication, rkey).toString();
  return `uri.eq.${standard},uri.eq.${legacy}`;
}

/**
 * Returns an OR filter string for Supabase queries to match a publication by name
 * or by either namespace URI. Used when the rkey might be the publication name.
 */
export function publicationNameOrUriFilter(
  did: string,
  nameOrRkey: string,
): string {
  let standard, legacy;
  if (RECORD_KEY.test(nameOrRkey)) {
    standard = AtUri.make(
      did,
      ids.SiteStandardPublication,
      nameOrRkey,
    ).toString();
    legacy = AtUri.make(did, ids.PubLeafletPublication, nameOrRkey).toString();
  }
  // The name comes straight from the URL path; escape PostgREST's
  // quoted-value metacharacters so it can't break the filter grammar.
  const quotedName = `"${nameOrRkey.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return `name.eq.${quotedName},uri.eq."${standard}",uri.eq."${legacy}"`;
}
