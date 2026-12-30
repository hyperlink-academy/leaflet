// Both uris a publication can be stored under, whichever one is passed in.
// String-only so client bundles can use it.
export function publicationUriVariants(uri: string): string[] {
  const match = uri.match(
    /^(at:\/\/[^/]+)\/(?:pub\.leaflet|site\.standard)\.publication\/([^/]+)$/,
  );
  if (!match) return [uri];
  const [, repo, rkey] = match;
  return [
    `${repo}/site.standard.publication/${rkey}`,
    `${repo}/pub.leaflet.publication/${rkey}`,
  ];
}
