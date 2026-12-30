import { AtUri } from "@atproto/syntax";

type Publication = { uri: string; name: string; identity_did: string };

/**
 * Whether a post belongs under a publication URL segment: its publication's
 * current name or rkey, or anything that resolves to that publication
 * (`resolvedUri`), such as its name from before the migration. An old name since
 * taken by another publication resolves to that one, so it doesn't count.
 */
export function matchesPublicationSegment(
  pub: Publication | null | undefined,
  did: string,
  segment: string,
  resolvedUri: string | undefined,
): boolean {
  if (!pub || pub.identity_did !== did) return false;
  if (pub.uri === resolvedUri || pub.name === segment) return true;
  try {
    return new AtUri(pub.uri).rkey === segment;
  } catch {
    return false;
  }
}
