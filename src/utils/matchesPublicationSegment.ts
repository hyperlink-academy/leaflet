import { AtUri } from "@atproto/syntax";

type Publication = { uri: string; name: string; identity_did: string };

/**
 * Whether a post belongs under a publication URL segment, which may be any name
 * the publication has a row for, or its rkey.
 *
 * `candidates` are the post's publication rows: the one it's filed under and,
 * once migrated, the site.standard one served in its place. `resolvedUri` is the
 * publication the segment resolves to.
 */
export function matchesPublicationSegment(
  candidates: (Publication | null | undefined)[],
  did: string,
  segment: string,
  resolvedUri: string | undefined,
): boolean {
  return candidates.some((pub) => {
    if (!pub || pub.identity_did !== did) return false;
    if (pub.uri === resolvedUri || pub.name === segment) return true;
    try {
      return new AtUri(pub.uri).rkey === segment;
    } catch {
      return false;
    }
  });
}
