// The uri a publication has once migrated to site.standard, whether or not it
// has been: migration keeps the did and rkey. String-only so client bundles can
// use it without pulling in the lexicons.
export function standardPublicationUri(uri: string): string {
  return uri.replace(
    /^(at:\/\/[^/]+)\/pub\.leaflet\.publication\/([^/]+)$/,
    "$1/site.standard.publication/$2",
  );
}
