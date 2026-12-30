import { after } from "next/server";
import { inngest } from "app/api/inngest/client";

// Queues any Constellation backlinks the mentions table doesn't have yet, so
// the counts post lists read from it catch up with what the post page shows.
export function syncMissingBacklinks(args: {
  documentUri: string;
  documentUrl: string;
  backlinks: { uri: string }[];
  knownMentionUris: Iterable<string>;
}) {
  const known = new Set(args.knownMentionUris);
  const missing = [
    ...new Set(args.backlinks.map((b) => b.uri).filter((u) => !known.has(u))),
  ];
  if (missing.length === 0) return;

  const send = () =>
    inngest
      .send({
        name: "documents/sync-backlinks",
        data: {
          document_uri: args.documentUri,
          document_url: args.documentUrl,
          post_uris: missing,
        },
      })
      .catch((e) => console.error("[syncMissingBacklinks]", e));

  try {
    after(send);
  } catch {
    // Outside a request scope (e.g. a background job): send inline.
    void send();
  }
}
