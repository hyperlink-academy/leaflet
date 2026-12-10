import { getBasePublicationURL } from "src/utils/getPublicationURL";

// The publication's own /lish path rather than a bare /icon: middleware only
// maps /icon onto a publication on that publication's domain, so on leaflet.pub
// (/lish pages, the dashboard) a bare /icon hits an unrelated route and the
// browser falls back to the Leaflet favicon. /lish paths pass through
// middleware on every host, and the path depends only on the publication, so
// one ISR entry still serves every domain. No `type`: the route serves the
// publication's logo as PNG, or the themed Leaflet leaf as SVG when it has none.
export function publicationFavicon(publication: {
  uri: string;
  record: unknown;
}) {
  return {
    url: `${getBasePublicationURL(publication)}/icon`,
    sizes: "32x32",
  };
}
