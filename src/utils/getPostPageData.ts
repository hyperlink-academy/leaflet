import { cache } from "react";
import { savedCtaDefaults } from "src/publicationDefaults";
import { supabaseServerClient } from "supabase/serverClient";
import { AtUri } from "@atproto/syntax";
import {
  normalizeDocumentRecord,
  normalizePublicationRecord,
} from "src/utils/normalizeRecords";
import { resolvePublicationTheme } from "lexicons/src/normalize";
import { PubLeafletComment } from "lexicons/api";
import { documentUriFilter } from "src/utils/uriHelpers";
import { getDocumentURL } from "src/utils/getPublicationURL";
import { getDocumentPages } from "src/utils/normalizeRecords";
import {
  buildMembershipTiers,
  getDocumentWiderRelease,
  getGatedPostPolicy,
  postHasMembersDelimiter,
  truncatePagesAtMembersDelimiter,
  type GatePolicy,
  type MembershipTiers,
  type WiderRelease,
} from "src/membership";
import {
  projectDocumentRowForClient,
  projectPublicationForClient,
} from "./postPageProjection";
import { resolveDocumentFilter } from "./resolveDocumentFilter";
import { fetchPublicationForPage } from "app/(app)/(published)/lish/[did]/[publication]/getPublicationForPage";
import { getPostImagePreloads } from "app/(app)/(published)/lish/[did]/[publication]/[rkey]/getPostImagePreloads";
import { prevNextAround, sortPostsForPrevNext } from "src/utils/prevNextPosts";
import { replyTargets } from "src/documentReplies";
import { preferStandardPublications } from "src/utils/preferStandardPublications";
import { matchesPublicationSegment } from "src/utils/matchesPublicationSegment";

const PUBLICATION_SELECT = `uri, name, identity_did, record, defaults,
          documents_in_publications(members_only, documents(uri, sort_date, title:data->>title, publishedAt:data->>publishedAt)),
          publication_newsletter_settings(enabled),
          publication_membership_settings(enabled, subscriber_tier_name, subscriber_tier_description),
          publication_membership_tiers(id, name, description, billing, price_cents, annual_price_cents, active, sort_order)` as const;

export const getPostPageData = cache(async function getPostPageData(
  did: string,
  rkey: string,
  publicationName?: string,
) {
  // Per-request memoized alongside the page's own publication fetch, so the
  // path resolver can filter on the indexed publication column.
  let pub = publicationName
    ? await fetchPublicationForPage(did, publicationName)
    : null;
  let filter = pub
    ? await resolveDocumentFilter(did, pub.uri, rkey)
    : documentUriFilter(did, rkey);
  let { data: documents } = await supabaseServerClient
    .from("documents")
    .select(
      `
        data,
        uri,
        comments_on_documents(record),
        documents_in_publications(publications(${PUBLICATION_SELECT})),
        document_mentions_in_bsky(uri, link),
        recommends_on_documents(count),
        document_replies!document_replies_document_fkey(uri, subject,
          documents!document_replies_subject_fkey(uri, data,
            documents_in_publications(publications(uri, record))))
        `,
    )
    .or(filter)
    .order("uri", { ascending: false })
    .limit(1);
  const filedDocument = documents?.[0];

  if (!filedDocument) return null;
  const [document] = await preferStandardPublications([filedDocument], (uris) =>
    supabaseServerClient
      .from("publications")
      .select(PUBLICATION_SELECT)
      .in("uri", uris),
  );
  const filedPublication =
    filedDocument.documents_in_publications[0]?.publications;
  const documentPublication =
    document.documents_in_publications[0]?.publications;

  // A publication-addressed URL must resolve within that publication.
  // resolveDocumentFilter falls back to a bare did+rkey match when the
  // (publication, path) lookup misses, which would otherwise serve the post
  // under any publication segment — minting a permanent ISR entry per
  // spelling.
  if (
    publicationName &&
    !matchesPublicationSegment(
      [documentPublication, filedPublication],
      did,
      publicationName,
      pub?.uri,
    )
  )
    return null;

  // Normalize the document record - this is the primary way consumers should access document data
  const normalizedDocument = normalizeDocumentRecord(
    document.data,
    document.uri,
  );
  if (!normalizedDocument) return null;

  // Normalize the publication record - this is the primary way consumers should access publication data
  const normalizedPublication = normalizePublicationRecord(
    documentPublication?.record,
  );

  // Members-only gating: when the post's first page carries a delimiter, drop
  // everything after it before the record leaves the server. Gating doesn't
  // depend on monetization — a publication without it can still gate to free
  // subscribers. This render is identity-free by construction — every viewer
  // gets the gated variant so the page stays cacheable — and entitled readers
  // unlock the tail client-side via getUnlockedPost.
  const gatePub = documentPublication;
  const membershipTiers = buildMembershipTiers(
    gatePub?.publication_membership_settings,
    gatePub?.publication_membership_settings?.enabled
      ? gatePub?.publication_membership_tiers ?? []
      : [],
  );
  let membersOnly: {
    gated: boolean;
    tiers: MembershipTiers;
    gatePolicy: GatePolicy | null;
    widerRelease: WiderRelease | null;
  } = {
    gated: false,
    tiers: membershipTiers,
    gatePolicy: null,
    widerRelease: null,
  };
  if (postHasMembersDelimiter(normalizedDocument)) {
    const gatePolicy = getGatedPostPolicy(normalizedDocument);
    // normalizeDocumentRecord shares the pages array with `document.data`, so
    // this one splice gates both the normalized view and the raw record we
    // return. See the by-reference test in src/membership.test.ts.
    const pages = getDocumentPages(normalizedDocument);
    if (pages) truncatePagesAtMembersDelimiter(pages);
    membersOnly = {
      gated: true,
      tiers: membershipTiers,
      gatePolicy,
      widerRelease: getDocumentWiderRelease(normalizedDocument),
    };
  }

  type Neighbour = {
    uri: string;
    title: string;
    membersOnly: boolean;
    images?: string[];
  };
  let prevNext:
    | {
        prev?: Neighbour;
        next?: Neighbour;
        first?: { uri: string; title: string };
        last?: { uri: string; title: string };
        prevPreload?: string;
        nextPreload?: string;
      }
    | undefined;

  const currentPublishedAt = normalizedDocument.publishedAt;
  // A post filed under the legacy publication isn't among the migrated one's
  // posts, but still pages through them.
  const siblingDocs = documentPublication?.documents_in_publications;
  const ownEntry = filedPublication?.documents_in_publications.find(
    (dip) => dip.documents?.uri === document.uri,
  );
  const allDocs =
    siblingDocs &&
    ownEntry &&
    !siblingDocs.some((dip) => dip.documents?.uri === document.uri)
      ? [...siblingDocs, ownEntry]
      : siblingDocs;

  if (currentPublishedAt && allDocs) {
    const sortedDocs = sortPostsForPrevNext(
      allDocs.flatMap((dip) =>
        dip.documents
          ? [{ ...dip.documents, membersOnly: dip.members_only }]
          : [],
      ),
    );

    const around = prevNextAround(sortedDocs, document.uri);

    if (around) {
      type Doc = (typeof sortedDocs)[number];
      const ref = (doc: Doc) => ({
        uri: doc.uri || "",
        title: doc.title || "",
      });
      const neighbour = (doc: Doc): Neighbour => ({
        ...ref(doc),
        membersOnly: doc.membersOnly,
      });
      prevNext = {
        prev: around.prev && neighbour(around.prev),
        next: around.next && neighbour(around.next),
        first: around.first && ref(around.first),
        last: around.last && ref(around.last),
        prevPreload: around.prevPreload?.uri || undefined,
        nextPreload: around.nextPreload?.uri || undefined,
      };
    }
  }

  // Fetch constellation backlinks for mentions
  const postUrl = getDocumentURL(
    normalizedDocument,
    document.uri,
    normalizedPublication,
  );
  // Constellation needs an absolute URL
  const absolutePostUrl = postUrl.startsWith("/")
    ? `https://leaflet.pub${postUrl}`
    : postUrl;

  const warm =
    prevNext && (normalizedPublication?.preferences?.showPrevNext ?? true)
      ? [prevNext.next, prevNext.prev].filter((n): n is Neighbour => !!n)
      : [];
  const [constellationBacklinks, neighbourImages, replyingTo] =
    await Promise.all([
      getConstellationBacklinks(absolutePostUrl, document.uri),
      getPostImagePreloads(warm),
      replyTargets(document.document_replies),
    ]);
  for (const neighbour of warm)
    neighbour.images = neighbourImages.get(neighbour.uri);

  // Deduplicate constellation backlinks (same post could appear in both links and embeds)
  const uniqueBacklinks = Array.from(
    new Map(constellationBacklinks.map((b) => [b.uri, b])).values(),
  );

  // Combine database mentions (already deduplicated by DB constraint) and
  // constellation backlinks. Quote posts published through our share flow are
  // both a DB mention and an associatedRefs backlink, so filter those out.
  const dbMentionUris = new Set(
    document.document_mentions_in_bsky.map((m) => m.uri),
  );
  const quotesAndMentions: { uri: string; link?: string }[] = [
    // Database mentions (quotes with link to quoted content)
    ...document.document_mentions_in_bsky.map((m) => ({
      uri: m.uri,
      link: m.link,
    })),
    // Constellation backlinks (direct post mentions without quote context)
    ...uniqueBacklinks.filter((b) => !dbMentionUris.has(b.uri)),
  ];

  let theme =
    resolvePublicationTheme(normalizedPublication) || normalizedDocument?.theme;

  // Build explicit publication context for consumers
  const publication = projectPublicationForClient(documentPublication);
  const recommendsCount = document.recommends_on_documents?.[0]?.count ?? 0;

  // Comments are counted per-page so subpages (and the main page) each show only
  // their own discussion. Comments on the main page have no `onPage`, so they're
  // keyed under "". `commentsCount` remains the document-wide total.
  const commentRecords = document.comments_on_documents ?? [];
  const commentsCountByPage: Record<string, number> = {};
  for (const c of commentRecords) {
    const onPage = (c.record as PubLeafletComment.Record)?.onPage ?? "";
    commentsCountByPage[onPage] = (commentsCountByPage[onPage] ?? 0) + 1;
  }
  const commentsCount = commentRecords.length;

  return {
    // Allow-listed subset of the query result — see postPageProjection.ts. The
    // rest (sibling post records, comment records, the publication's membership
    // config) is server-only working data for the fields computed above.
    ...projectDocumentRowForClient(document),
    // Pre-normalized data - consumers should use these instead of normalizing themselves
    normalizedDocument,
    normalizedPublication,
    postUrl,
    quotesAndMentions,
    theme,
    prevNext,
    membersOnly,
    cta: savedCtaDefaults(documentPublication?.defaults),
    // Explicit relational data for DocumentContext
    publication,
    commentsCount,
    commentsCountByPage,
    mentions: document.document_mentions_in_bsky,
    // Recommends data
    recommendsCount,
    // The posts this one is shown on as an accepted reply
    replyingTo,
  };
});

export type PostPageData = Awaited<ReturnType<typeof getPostPageData>>;

const headers = {
  "Content-type": "application/json",
  "user-agent": "leaflet.pub",
};

// Fetch constellation backlinks without hydrating with Bluesky post data.
// Posts that share via the standard.site external embed (like our own publish
// flow) carry the document's at-uri in the embed's associatedRefs, while their
// visible url is often utm-tagged and misses the plain-url subject — so when we
// know the document uri we query those paths too.
export async function getConstellationBacklinks(
  url: string,
  documentUri?: string,
): Promise<{ uri: string }[]> {
  try {
    let queries = [
      { subject: url, source: "app.bsky.feed.post:embed.external.uri" },
      {
        subject: url,
        source:
          "app.bsky.feed.post:facets[].features[app.bsky.richtext.facet#link].uri",
      },
      ...(documentUri
        ? [
            {
              subject: documentUri,
              source:
                "app.bsky.feed.post:embed.external.associatedRefs[com.atproto.repo.strongRef].uri",
            },
            {
              subject: documentUri,
              source:
                "app.bsky.feed.post:embed.media.external.associatedRefs[com.atproto.repo.strongRef].uri",
            },
          ]
        : []),
    ];

    let responses = (await Promise.all(
      queries.map(({ subject, source }) =>
        fetch(
          `https://constellation.microcosm.blue/xrpc/blue.microcosm.links.getBacklinks?subject=${encodeURIComponent(subject)}&source=${encodeURIComponent(source)}`,
          { headers, next: { revalidate: 3600 } },
        ).then((req) => req.json()),
      ),
    )) as ConstellationResponse[];

    let uris = responses
      .flatMap((r) => r.records)
      .map((i) => AtUri.make(i.did, i.collection, i.rkey).toString());

    return uris.map((uri) => ({ uri }));
  } catch (e) {
    return [];
  }
}

type ConstellationResponse = {
  records: { did: string; collection: string; rkey: string }[];
};
