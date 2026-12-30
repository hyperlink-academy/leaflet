"use server";

import { AtpAgent, AppBskyFeedDefs } from "@atproto/api";
import { supabaseServerClient } from "supabase/serverClient";
import { getViewerIdentity } from "actions/viewerIdentity";
import { normalizeDocumentRecord } from "src/utils/normalizeRecords";
import { getDocumentPages } from "lexicons/src/normalize";
import {
  getGatedPostPolicy,
  isEntitledToGatedPost,
  postHasMembersDelimiter,
} from "src/membership";
import {
  getReaderMembership,
  isPublicationSubscriber,
} from "src/membership.server";
import { collectAndFetchBlockResources } from "app/(app)/(published)/lish/[did]/[publication]/[rkey]/collectAndFetchBlockResources";
import type { PollData } from "app/(app)/(published)/lish/[did]/[publication]/[rkey]/fetchPollData";
import type { StandardSitePostData } from "app/api/rpc/[command]/get_standard_site_posts";
import type { StandardSitePublicationData } from "app/api/rpc/[command]/get_standard_site_publications";
import type { PubLeafletContent } from "lexicons/api";
import { standardPublicationUri } from "src/utils/standardPublicationUri";
import { preferStandardPublications } from "src/utils/preferStandardPublications";
import type { DocumentReply } from "src/documentReplies";
import type { DocumentQuestion } from "src/documentQuestions";

export type UnlockedPost = {
  pages: PubLeafletContent.Main["pages"];
  bskyPostData: AppBskyFeedDefs.PostView[];
  standardSitePostData: StandardSitePostData[];
  standardSitePublicationData: StandardSitePublicationData[];
  pollData: PollData[];
  replyData: DocumentReply[];
  questionData: DocumentQuestion[];
  tierNames: Record<string, string>;
};

// Companion to getPostPageData's unconditional gating: published pages render
// the truncated variant for everyone, and an entitled reader swaps the full
// post in from here. The entitlement check is the only thing standing between a
// caller and the gated blocks, so it happens here, server-side, over rows this
// function fetches itself — the uri argument is a lookup key, not a claim.
export async function getUnlockedPost(
  uri: string,
): Promise<{ entitled: false } | ({ entitled: true } & UnlockedPost)> {
  const identity = await getViewerIdentity();
  if (!identity) return { entitled: false };

  const { data: document } = await supabaseServerClient
    .from("documents")
    .select(
      `data, uri,
       documents_in_publications(publications(uri, identity_did,
         publication_contributors(contributor_did, confirmed)))`,
    )
    .eq("uri", uri)
    .order("publication", { referencedTable: "documents_in_publications" })
    .maybeSingle();
  if (!document) return { entitled: false };
  // Entitlements hang off the publication the post page shows.
  const [{ documents_in_publications }] = await preferStandardPublications(
    [document],
    (uris) =>
      supabaseServerClient
        .from("publications")
        .select(
          "uri, identity_did, publication_contributors(contributor_did, confirmed)",
        )
        .in("uri", uris),
  );
  const pub = documents_in_publications[0]?.publications;
  if (!pub) return { entitled: false };
  // Readers of a post filed under the legacy publication may have subscribed or
  // paid there, so either uri entitles them.
  const publicationUris = new Set([pub.uri]);
  for (const { publications: filed } of document.documents_in_publications)
    if (filed && standardPublicationUri(filed.uri) === pub.uri)
      publicationUris.add(filed.uri);

  const record = normalizeDocumentRecord(document.data, document.uri);
  if (!record || !postHasMembersDelimiter(record)) return { entitled: false };

  const rows = {
    viewerDid: identity.atp_did,
    ownerDid: pub.identity_did,
    contributors: pub.publication_contributors,
  };
  const gatePolicy = getGatedPostPolicy(record);
  const entitlements = await Promise.all(
    [...publicationUris].map(async (publicationUri) => {
      const [paidMembership, isSubscriber] = await Promise.all([
        getReaderMembership(publicationUri, identity.id),
        isPublicationSubscriber(publicationUri, identity),
      ]);
      return isEntitledToGatedPost({
        ...rows,
        paidMembership,
        gatePolicy,
        isSubscriber,
      });
    }),
  );
  if (!entitlements.some(Boolean)) return { entitled: false };

  const pages = getDocumentPages(record);
  if (!pages) return { entitled: false };

  const agent = new AtpAgent({
    service: "https://public.api.bsky.app",
    fetch: (...args) =>
      fetch(args[0], { ...args[1], next: { revalidate: 3600 } }),
  });
  const {
    bskyPostData,
    standardSitePostData,
    standardSitePublicationData,
    pollData,
    replyData,
    questionData,
    tierNames,
  } = await collectAndFetchBlockResources({
    agent,
    documentUri: document.uri,
    publicationUri: pub.uri,
    pages: pages as Parameters<
      typeof collectAndFetchBlockResources
    >[0]["pages"],
    skipCodeBlocks: true,
  });

  return {
    entitled: true,
    pages,
    // Mirrors DocumentPageRenderer's round-trip so the client merges shapes
    // identical to the ones the page shipped (the agent's post views carry
    // undefined-valued keys that RSC serialization otherwise preserves).
    bskyPostData: JSON.parse(JSON.stringify(bskyPostData)),
    standardSitePostData: JSON.parse(JSON.stringify(standardSitePostData)),
    standardSitePublicationData: JSON.parse(
      JSON.stringify(standardSitePublicationData),
    ),
    pollData,
    replyData,
    questionData,
    tierNames,
  };
}
