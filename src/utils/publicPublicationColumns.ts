// The publications columns any viewer may see. Select these, never `*`, in
// anything that reaches a client: `draft_leaflet` is an edit link to the
// publication's draft pages, honoured with no auth check.
export const PUBLIC_PUBLICATION_COLUMNS =
  "uri, name, identity_did, indexed_at, record";
