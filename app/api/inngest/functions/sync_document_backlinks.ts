import { supabaseServerClient } from "supabase/serverClient";
import { inngest, events } from "../client";
import { AppBskyFeedDefs, AtpAgent } from "@atproto/api";
import { Json } from "supabase/database.types";
import { getConstellationBacklinks } from "src/utils/getPostPageData";
import { getDocumentURL } from "src/utils/getPublicationURL";
import {
  normalizeDocumentRecord,
  normalizePublicationRecord,
} from "src/utils/normalizeRecords";

// Persists Constellation backlinks (Bluesky posts that link to or embed a
// document without going through our quote-share flow) into
// document_mentions_in_bsky, so post lists that only read the table's count
// agree with the post page, which merges the live backlinks in.
export const sync_document_backlinks = inngest.createFunction(
  {
    id: "sync_document_backlinks",
    triggers: [events.documentsSyncBacklinks],
    // Every view of a post with unsynced backlinks sends this event until the
    // first run lands, so collapse the burst into one run per document.
    debounce: { key: "event.data.document_uri", period: "1m" },
  },
  async ({ event, step }) => {
    const { document_uri, document_url, post_uris } = event.data;

    const missing = await step.run("find-missing", async () => {
      const { data } = await supabaseServerClient
        .from("document_mentions_in_bsky")
        .select("uri")
        .eq("document", document_uri);
      const known = new Set((data ?? []).map((m) => m.uri));
      return [...new Set(post_uris)].filter((uri) => !known.has(uri));
    });
    if (missing.length === 0) return { synced: 0 };

    const posts = await step.run("get-bsky-posts", async () => {
      const agent = new AtpAgent({ service: "https://public.api.bsky.app" });
      const found: AppBskyFeedDefs.PostView[] = [];
      for (let i = 0; i < missing.length; i += 25) {
        const res = await agent.app.bsky.feed.getPosts({
          uris: missing.slice(i, i + 25),
        });
        found.push(...res.data.posts);
      }
      return found;
    });
    if (posts.length === 0) return { synced: 0 };

    await step.run("index-backlinks", async () => {
      const { error: postsError } = await supabaseServerClient
        .from("bsky_posts")
        .upsert(
          posts.map((post) => ({
            uri: post.uri,
            cid: post.cid,
            post_view: post as unknown as Json,
          })),
        );
      if (postsError) throw postsError;

      const { error } = await supabaseServerClient
        .from("document_mentions_in_bsky")
        .upsert(
          posts.map((post) => ({
            uri: post.uri,
            document: document_uri,
            link: quoteUrl(post) ?? document_url,
          })),
          { onConflict: "uri,document", ignoreDuplicates: true },
        );
      if (error) throw error;
    });

    return { synced: posts.length };
  },
);

// A backlink to an /l-quote/ url keeps it, so it resolves to its quoted
// position like a share-flow quote does. Any other embed may be an unrelated
// site (the document can be linked from a facet alone), so it isn't stored.
function quoteUrl(post: { record: unknown }): string | undefined {
  const record = post.record as {
    embed?: {
      external?: { uri?: string };
      media?: { external?: { uri?: string } };
    };
  };
  const uri = record.embed?.external?.uri ?? record.embed?.media?.external?.uri;
  return uri?.includes("/l-quote/") ? uri : undefined;
}

const BACKFILL_PAGE_SIZE = 50;
const BACKFILL_PAGES_PER_RUN = 20;
const CONSTELLATION_CONCURRENCY = 5;

// One-off catch-up for documents nobody has viewed since backlinks started
// being synced on view. Walks every document by uri, and re-sends itself with
// a cursor every BACKFILL_PAGES_PER_RUN pages to stay under Inngest's per-run
// step limit. Start it by sending `documents/backfill-backlinks` with `{}`.
export const backfill_document_backlinks = inngest.createFunction(
  {
    id: "backfill_document_backlinks",
    triggers: [events.documentsBackfillBacklinks],
    concurrency: { limit: 1 },
  },
  async ({ event, step }) => {
    let cursor = event.data.cursor ?? "";
    let queued = 0;

    for (let page = 0; page < BACKFILL_PAGES_PER_RUN; page++) {
      const result = await step.run(`page-${page}`, () => backfillPage(cursor));
      queued += result.events.length;
      if (result.events.length > 0)
        await step.sendEvent(`sync-${page}`, result.events);
      if (!result.nextCursor) return { done: true, queued };
      cursor = result.nextCursor;
      // Constellation is a free community service; don't hammer it.
      await step.sleep(`pause-${page}`, "2s");
    }

    await step.sendEvent("continue", {
      name: "documents/backfill-backlinks",
      data: { cursor },
    });
    return { done: false, queued, cursor };
  },
);

async function backfillPage(cursor: string) {
  // plan-checked: ordered and paged by the table's own primary key with no
  // row-restricting embed, so each page is a bounded index range scan.
  const { data: docs, error } = await supabaseServerClient
    .from("documents")
    .select("uri, data, documents_in_publications(publications(uri, record))")
    .gt("uri", cursor)
    .order("uri", { ascending: true })
    .limit(BACKFILL_PAGE_SIZE);
  if (error) throw error;
  if (!docs || docs.length === 0) return { events: [], nextCursor: null };

  const targets = docs.flatMap((doc) => {
    const normalized = normalizeDocumentRecord(doc.data, doc.uri);
    if (!normalized) return [];
    const pub = doc.documents_in_publications?.[0]?.publications;
    const pubRecord = pub ? normalizePublicationRecord(pub.record) : null;
    const url = getDocumentURL(normalized, doc.uri, pubRecord);
    return [
      {
        uri: doc.uri,
        url: url.startsWith("/") ? `https://leaflet.pub${url}` : url,
      },
    ];
  });

  const { data: mentions, error: mentionsError } = await supabaseServerClient
    .from("document_mentions_in_bsky")
    .select("uri, document")
    .in(
      "document",
      targets.map((t) => t.uri),
    );
  if (mentionsError) throw mentionsError;
  const known = new Set((mentions ?? []).map((m) => `${m.document} ${m.uri}`));

  const events: {
    name: "documents/sync-backlinks";
    data: { document_uri: string; document_url: string; post_uris: string[] };
  }[] = [];
  for (let i = 0; i < targets.length; i += CONSTELLATION_CONCURRENCY) {
    const batch = targets.slice(i, i + CONSTELLATION_CONCURRENCY);
    const results = await Promise.all(
      batch.map((t) => getConstellationBacklinks(t.url, t.uri)),
    );
    batch.forEach((t, j) => {
      const missing = [
        ...new Set(
          results[j]
            .map((b) => b.uri)
            .filter((u) => !known.has(`${t.uri} ${u}`)),
        ),
      ];
      if (missing.length > 0)
        events.push({
          name: "documents/sync-backlinks",
          data: {
            document_uri: t.uri,
            document_url: t.url,
            post_uris: missing,
          },
        });
    });
  }

  return {
    events,
    nextCursor:
      docs.length < BACKFILL_PAGE_SIZE ? null : docs[docs.length - 1].uri,
  };
}
