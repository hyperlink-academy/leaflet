"use server";

import { PUBLIC_PUBLICATION_COLUMNS } from "src/utils/publicPublicationColumns";
import { supabaseServerClient } from "supabase/serverClient";
import { Tables, TablesInsert } from "supabase/database.types";
import { AtUri } from "@atproto/syntax";
import type {
  PubLeafletInteractionsQuestion,
  PubLeafletInteractionsReply,
} from "lexicons/api";
import { questionsBlocksOf } from "src/questionsBlocks";
import { replyBlocksOf } from "src/documentReplies";
import { resolveInteractionBlock } from "src/utils/documentHasBlock";
import { interactionBlockAnchor } from "src/utils/interactionBlockAnchor";
import { idResolver, getProfiles, type Profile } from "src/identity";
import {
  normalizeDocumentRecord,
  normalizePublicationRecord,
} from "src/utils/normalizeRecords";
import { normalizeDocumentPreview } from "src/membership";

type NotificationRow = Tables<"notifications">;

export type Notification = Omit<TablesInsert<"notifications">, "data"> & {
  data: NotificationData;
};

type NotificationProfile = Pick<
  Profile,
  "did" | "handle" | "displayName" | "avatar"
>;

function toNotificationProfile(
  p: Profile | null | undefined,
): NotificationProfile | null {
  if (!p) return null;
  return {
    did: p.did,
    handle: p.handle,
    displayName: p.displayName,
    avatar: p.avatar,
  };
}

export type NotificationData =
  | { type: "comment"; comment_uri: string; parent_uri?: string }
  | { type: "subscribe"; subscription_uri: string }
  | { type: "quote"; bsky_post_uri: string; document_uri: string }
  | { type: "bsky_post_embed"; document_uri: string; bsky_post_uri: string }
  | { type: "mention"; document_uri: string; mention_type: "did" }
  | { type: "mention"; document_uri: string; mention_type: "publication"; mentioned_uri: string }
  | { type: "mention"; document_uri: string; mention_type: "document"; mentioned_uri: string }
  | { type: "comment_mention"; comment_uri: string; mention_type: "did" }
  | { type: "comment_mention"; comment_uri: string; mention_type: "publication"; mentioned_uri: string }
  | { type: "comment_mention"; comment_uri: string; mention_type: "document"; mentioned_uri: string }
  | { type: "recommend"; document_uri: string; recommend_uri: string }
  | { type: "post_reply"; document_uri: string; reply_uri: string }
  | { type: "post_reply_accepted"; document_uri: string; reply_uri: string }
  | { type: "post_question"; document_uri: string; question_uri: string }
  | { type: "question_answered"; question_uri: string; document_uri: string }
  | { type: "new_member"; publication: string; membership_id: string };

export type HydratedNotification =
  | HydratedCommentNotification
  | HydratedSubscribeNotification
  | HydratedQuoteNotification
  | HydratedBskyPostEmbedNotification
  | HydratedMentionNotification
  | HydratedCommentMentionNotification
  | HydratedRecommendNotification
  | HydratedPostReplyNotification
  | HydratedPostReplyAcceptedNotification
  | HydratedPostQuestionNotification
  | HydratedQuestionAnsweredNotification
  | HydratedNewMemberNotification;
export async function hydrateNotifications(
  notifications: NotificationRow[],
): Promise<Array<HydratedNotification>> {
  // Call all hydrators in parallel
  const [commentNotifications, subscribeNotifications, quoteNotifications, bskyPostEmbedNotifications, mentionNotifications, commentMentionNotifications, recommendNotifications, newMemberNotifications, postReplyNotifications, postReplyAcceptedNotifications, postQuestionNotifications, questionAnsweredNotifications] = await Promise.all([
    hydrateCommentNotifications(notifications),
    hydrateSubscribeNotifications(notifications),
    hydrateQuoteNotifications(notifications),
    hydrateBskyPostEmbedNotifications(notifications),
    hydrateMentionNotifications(notifications),
    hydrateCommentMentionNotifications(notifications),
    hydrateRecommendNotifications(notifications),
    hydrateNewMemberNotifications(notifications),
    hydratePostReplyNotifications(notifications),
    hydratePostReplyAcceptedNotifications(notifications),
    hydratePostQuestionNotifications(notifications),
    hydrateQuestionAnsweredNotifications(notifications),
  ]);

  // Combine all hydrated notifications
  const allHydrated = [...commentNotifications, ...subscribeNotifications, ...quoteNotifications, ...bskyPostEmbedNotifications, ...mentionNotifications, ...commentMentionNotifications, ...recommendNotifications, ...newMemberNotifications, ...postReplyNotifications, ...postReplyAcceptedNotifications, ...postQuestionNotifications, ...questionAnsweredNotifications];

  // Sort by created_at to maintain order
  allHydrated.sort(
    (a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );

  return allHydrated;
}

// Type guard to extract notification type
type ExtractNotificationType<T extends NotificationData["type"]> = Extract<
  NotificationData,
  { type: T }
>;

export type HydratedCommentNotification = Awaited<
  ReturnType<typeof hydrateCommentNotifications>
>[0];

async function hydrateCommentNotifications(notifications: NotificationRow[]) {
  const commentNotifications = notifications.filter(
    (n): n is NotificationRow & { data: ExtractNotificationType<"comment"> } =>
      (n.data as NotificationData)?.type === "comment",
  );

  if (commentNotifications.length === 0) {
    return [];
  }

  // Fetch comment data from the database
  const commentUris = commentNotifications.flatMap((n) =>
    n.data.parent_uri
      ? [n.data.comment_uri, n.data.parent_uri]
      : [n.data.comment_uri],
  );
  const { data: comments } = await supabaseServerClient
    .from("comments_on_documents")
    .select(
      `*, documents(*, documents_in_publications(publications(${PUBLIC_PUBLICATION_COLUMNS})))`,
    )
    .in("uri", commentUris);
  // The rows ship whole, the parent comment's included.
  for (const c of comments ?? [])
    normalizeDocumentPreview(c.documents?.data, c.documents?.uri);

  const commenterDids = Array.from(
    new Set((comments ?? []).map((c) => new AtUri(c.uri).host)),
  );
  const profiles = await getProfiles(commenterDids);

  type CommentRow = NonNullable<typeof comments>[number];
  const attachProfile = (c: CommentRow) => ({
    ...c,
    profile: toNotificationProfile(profiles.get(new AtUri(c.uri).host)),
  });

  return commentNotifications
    .map((notification) => {
      const commentRow = comments?.find((c) => c.uri === notification.data.comment_uri);
      if (!commentRow) return null;
      const commentData = attachProfile(commentRow);
      const parentRow = notification.data.parent_uri
        ? comments?.find((c) => c.uri === notification.data.parent_uri)
        : undefined;
      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type: "comment" as const,
        comment_uri: notification.data.comment_uri,
        parentData: parentRow ? attachProfile(parentRow) : undefined,
        commentData,
        normalizedDocument: normalizeDocumentPreview(commentData.documents?.data, commentData.documents?.uri),
        normalizedPublication: normalizePublicationRecord(
          commentData.documents?.documents_in_publications[0]?.publications?.record,
        ),
      };
    })
    .filter((n) => n !== null);
}

export type HydratedSubscribeNotification = Awaited<
  ReturnType<typeof hydrateSubscribeNotifications>
>[0];

async function hydrateSubscribeNotifications(notifications: NotificationRow[]) {
  const subscribeNotifications = notifications.filter(
    (
      n,
    ): n is NotificationRow & { data: ExtractNotificationType<"subscribe"> } =>
      (n.data as NotificationData)?.type === "subscribe",
  );

  if (subscribeNotifications.length === 0) {
    return [];
  }

  // Fetch subscription data from the database with related data
  const subscriptionUris = subscribeNotifications.map(
    (n) => n.data.subscription_uri,
  );
  const { data: subscriptions } = await supabaseServerClient
    .from("publication_subscriptions")
    .select(`*, identities(atp_did), publications(${PUBLIC_PUBLICATION_COLUMNS})`)
    .in("uri", subscriptionUris);

  const subscriberDids = Array.from(
    new Set(
      (subscriptions ?? [])
        .map((s) => s.identities?.atp_did)
        .filter((d): d is string => !!d),
    ),
  );
  const profiles = await getProfiles(subscriberDids);

  return subscribeNotifications
    .map((notification) => {
      const subscriptionData = subscriptions?.find((s) => s.uri === notification.data.subscription_uri);
      if (!subscriptionData) return null;
      const subscriberDid = subscriptionData.identities?.atp_did ?? null;
      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type: "subscribe" as const,
        subscription_uri: notification.data.subscription_uri,
        subscriptionData: {
          ...subscriptionData,
          profile: subscriberDid
            ? toNotificationProfile(profiles.get(subscriberDid))
            : null,
        },
        normalizedPublication: normalizePublicationRecord(subscriptionData.publications?.record),
      };
    })
    .filter((n) => n !== null);
}

export type HydratedQuoteNotification = Awaited<
  ReturnType<typeof hydrateQuoteNotifications>
>[0];

async function hydrateQuoteNotifications(notifications: NotificationRow[]) {
  const quoteNotifications = notifications.filter(
    (n): n is NotificationRow & { data: ExtractNotificationType<"quote"> } =>
      (n.data as NotificationData)?.type === "quote",
  );

  if (quoteNotifications.length === 0) {
    return [];
  }

  // Fetch bsky post data and document data
  const bskyPostUris = quoteNotifications.map((n) => n.data.bsky_post_uri);
  const documentUris = quoteNotifications.map((n) => n.data.document_uri);

  const { data: bskyPosts } = await supabaseServerClient
    .from("bsky_posts")
    .select("*")
    .in("uri", bskyPostUris);

  const { data: documents } = await supabaseServerClient
    .from("documents")
    .select(`*, documents_in_publications(publications(${PUBLIC_PUBLICATION_COLUMNS}))`)
    .in("uri", documentUris);

  return quoteNotifications
    .map((notification) => {
      const bskyPost = bskyPosts?.find((p) => p.uri === notification.data.bsky_post_uri);
      const document = documents?.find((d) => d.uri === notification.data.document_uri);
      if (!bskyPost || !document) return null;
      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type: "quote" as const,
        bsky_post_uri: notification.data.bsky_post_uri,
        document_uri: notification.data.document_uri,
        bskyPost,
        document,
        normalizedDocument: normalizeDocumentPreview(document.data, document.uri),
        normalizedPublication: normalizePublicationRecord(
          document.documents_in_publications[0]?.publications?.record,
        ),
      };
    })
    .filter((n) => n !== null);
}

export type HydratedBskyPostEmbedNotification = Awaited<
  ReturnType<typeof hydrateBskyPostEmbedNotifications>
>[0];

async function hydrateBskyPostEmbedNotifications(notifications: NotificationRow[]) {
  const bskyPostEmbedNotifications = notifications.filter(
    (n): n is NotificationRow & { data: ExtractNotificationType<"bsky_post_embed"> } =>
      (n.data as NotificationData)?.type === "bsky_post_embed",
  );

  if (bskyPostEmbedNotifications.length === 0) {
    return [];
  }

  // Fetch document data (the leaflet that embedded the post)
  const documentUris = bskyPostEmbedNotifications.map((n) => n.data.document_uri);
  const bskyPostUris = bskyPostEmbedNotifications.map((n) => n.data.bsky_post_uri);

  const [{ data: documents }, { data: cachedBskyPosts }] = await Promise.all([
    supabaseServerClient
      .from("documents")
      .select(`*, documents_in_publications(publications(${PUBLIC_PUBLICATION_COLUMNS}))`)
      .in("uri", documentUris),
    supabaseServerClient
      .from("bsky_posts")
      .select("*")
      .in("uri", bskyPostUris),
  ]);

  // Find which posts we need to fetch from the API
  const cachedPostUris = new Set(cachedBskyPosts?.map((p) => p.uri) ?? []);
  const missingPostUris = bskyPostUris.filter((uri) => !cachedPostUris.has(uri));

  // Fetch missing posts from Bluesky API
  const fetchedPosts = new Map<string, { text: string } | null>();
  if (missingPostUris.length > 0) {
    try {
      const { AtpAgent } = await import("@atproto/api");
      const agent = new AtpAgent({ service: "https://public.api.bsky.app" });
      const response = await agent.app.bsky.feed.getPosts({ uris: missingPostUris });
      for (const post of response.data.posts) {
        const record = post.record as { text?: string };
        fetchedPosts.set(post.uri, { text: record.text ?? "" });
      }
    } catch (error) {
      console.error("Failed to fetch Bluesky posts:", error);
    }
  }

  // Extract unique DIDs from document URIs to resolve handles
  const documentCreatorDids = [...new Set(documentUris.map((uri) => new AtUri(uri).host))];

  // Resolve DIDs to handles in parallel
  const didToHandleMap = new Map<string, string | null>();
  await Promise.all(
    documentCreatorDids.map(async (did) => {
      try {
        const resolved = await idResolver.did.resolve(did);
        const handle = resolved?.alsoKnownAs?.[0]
          ? resolved.alsoKnownAs[0].slice(5) // Remove "at://" prefix
          : null;
        didToHandleMap.set(did, handle);
      } catch (error) {
        console.error(`Failed to resolve DID ${did}:`, error);
        didToHandleMap.set(did, null);
      }
    }),
  );

  return bskyPostEmbedNotifications
    .map((notification) => {
      const document = documents?.find((d) => d.uri === notification.data.document_uri);
      if (!document) return null;

      const documentCreatorDid = new AtUri(notification.data.document_uri).host;
      const documentCreatorHandle = didToHandleMap.get(documentCreatorDid) ?? null;

      // Get post text from cache or fetched data
      const cachedPost = cachedBskyPosts?.find((p) => p.uri === notification.data.bsky_post_uri);
      const postView = cachedPost?.post_view as { record?: { text?: string } } | undefined;
      const bskyPostText = postView?.record?.text ?? fetchedPosts.get(notification.data.bsky_post_uri)?.text ?? null;

      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type: "bsky_post_embed" as const,
        document_uri: notification.data.document_uri,
        bsky_post_uri: notification.data.bsky_post_uri,
        document,
        documentCreatorHandle,
        bskyPostText,
        normalizedDocument: normalizeDocumentPreview(document.data, document.uri),
        normalizedPublication: normalizePublicationRecord(
          document.documents_in_publications[0]?.publications?.record,
        ),
      };
    })
    .filter((n) => n !== null);
}

export type HydratedMentionNotification = Awaited<
  ReturnType<typeof hydrateMentionNotifications>
>[0];

async function hydrateMentionNotifications(notifications: NotificationRow[]) {
  const mentionNotifications = notifications.filter(
    (n): n is NotificationRow & { data: ExtractNotificationType<"mention"> } =>
      (n.data as NotificationData)?.type === "mention",
  );

  if (mentionNotifications.length === 0) {
    return [];
  }

  // Fetch document data from the database
  const documentUris = mentionNotifications.map((n) => n.data.document_uri);
  const { data: documents } = await supabaseServerClient
    .from("documents")
    .select(`*, documents_in_publications(publications(${PUBLIC_PUBLICATION_COLUMNS}))`)
    .in("uri", documentUris);

  // Extract unique DIDs from document URIs to resolve handles
  const documentCreatorDids = [...new Set(documentUris.map((uri) => new AtUri(uri).host))];

  // Resolve DIDs to handles in parallel
  const didToHandleMap = new Map<string, string | null>();
  await Promise.all(
    documentCreatorDids.map(async (did) => {
      try {
        const resolved = await idResolver.did.resolve(did);
        const handle = resolved?.alsoKnownAs?.[0]
          ? resolved.alsoKnownAs[0].slice(5) // Remove "at://" prefix
          : null;
        didToHandleMap.set(did, handle);
      } catch (error) {
        console.error(`Failed to resolve DID ${did}:`, error);
        didToHandleMap.set(did, null);
      }
    }),
  );

  // Fetch mentioned publications and documents
  const mentionedPublicationUris = mentionNotifications
    .filter((n) => n.data.mention_type === "publication")
    .map((n) => (n.data as Extract<ExtractNotificationType<"mention">, { mention_type: "publication" }>).mentioned_uri);

  const mentionedDocumentUris = mentionNotifications
    .filter((n) => n.data.mention_type === "document")
    .map((n) => (n.data as Extract<ExtractNotificationType<"mention">, { mention_type: "document" }>).mentioned_uri);

  const [{ data: mentionedPublications }, { data: mentionedDocuments }] = await Promise.all([
    mentionedPublicationUris.length > 0
      ? supabaseServerClient
          .from("publications")
          .select("*")
          .in("uri", mentionedPublicationUris)
      : Promise.resolve({ data: [] }),
    mentionedDocumentUris.length > 0
      ? supabaseServerClient
          .from("documents")
          .select(`*, documents_in_publications(publications(${PUBLIC_PUBLICATION_COLUMNS}))`)
          .in("uri", mentionedDocumentUris)
      : Promise.resolve({ data: [] }),
  ]);

  return mentionNotifications
    .map((notification) => {
      const document = documents?.find((d) => d.uri === notification.data.document_uri);
      if (!document) return null;

      const mentionedUri = notification.data.mention_type !== "did"
        ? (notification.data as Extract<ExtractNotificationType<"mention">, { mentioned_uri: string }>).mentioned_uri
        : undefined;

      const documentCreatorDid = new AtUri(notification.data.document_uri).host;
      const documentCreatorHandle = didToHandleMap.get(documentCreatorDid) ?? null;

      const mentionedPublication = mentionedUri ? mentionedPublications?.find((p) => p.uri === mentionedUri) : undefined;
      const mentionedDoc = mentionedUri ? mentionedDocuments?.find((d) => d.uri === mentionedUri) : undefined;

      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type: "mention" as const,
        document_uri: notification.data.document_uri,
        mention_type: notification.data.mention_type,
        mentioned_uri: mentionedUri,
        document,
        documentCreatorHandle,
        mentionedPublication,
        mentionedDocument: mentionedDoc,
        normalizedDocument: normalizeDocumentPreview(document.data, document.uri),
        normalizedPublication: normalizePublicationRecord(
          document.documents_in_publications[0]?.publications?.record,
        ),
        normalizedMentionedPublication: normalizePublicationRecord(mentionedPublication?.record),
        normalizedMentionedDocument: normalizeDocumentPreview(mentionedDoc?.data, mentionedDoc?.uri),
      };
    })
    .filter((n) => n !== null);
}

export type HydratedCommentMentionNotification = Awaited<
  ReturnType<typeof hydrateCommentMentionNotifications>
>[0];

async function hydrateCommentMentionNotifications(notifications: NotificationRow[]) {
  const commentMentionNotifications = notifications.filter(
    (n): n is NotificationRow & { data: ExtractNotificationType<"comment_mention"> } =>
      (n.data as NotificationData)?.type === "comment_mention",
  );

  if (commentMentionNotifications.length === 0) {
    return [];
  }

  // Fetch comment data from the database
  const commentUris = commentMentionNotifications.map((n) => n.data.comment_uri);
  const { data: comments } = await supabaseServerClient
    .from("comments_on_documents")
    .select(
      `*, documents(*, documents_in_publications(publications(${PUBLIC_PUBLICATION_COLUMNS})))`,
    )
    .in("uri", commentUris);

  // Extract unique DIDs from comment URIs to resolve handles
  const commenterDids = [...new Set(commentUris.map((uri) => new AtUri(uri).host))];

  // Resolve DIDs to handles in parallel + batch profile fetch
  const didToHandleMap = new Map<string, string | null>();
  const [profiles] = await Promise.all([
    getProfiles(commenterDids),
    Promise.all(
      commenterDids.map(async (did) => {
        try {
          const resolved = await idResolver.did.resolve(did);
          const handle = resolved?.alsoKnownAs?.[0]
            ? resolved.alsoKnownAs[0].slice(5) // Remove "at://" prefix
            : null;
          didToHandleMap.set(did, handle);
        } catch (error) {
          console.error(`Failed to resolve DID ${did}:`, error);
          didToHandleMap.set(did, null);
        }
      }),
    ),
  ]);

  // Fetch mentioned publications and documents
  const mentionedPublicationUris = commentMentionNotifications
    .filter((n) => n.data.mention_type === "publication")
    .map((n) => (n.data as Extract<ExtractNotificationType<"comment_mention">, { mention_type: "publication" }>).mentioned_uri);

  const mentionedDocumentUris = commentMentionNotifications
    .filter((n) => n.data.mention_type === "document")
    .map((n) => (n.data as Extract<ExtractNotificationType<"comment_mention">, { mention_type: "document" }>).mentioned_uri);

  const [{ data: mentionedPublications }, { data: mentionedDocuments }] = await Promise.all([
    mentionedPublicationUris.length > 0
      ? supabaseServerClient
          .from("publications")
          .select("*")
          .in("uri", mentionedPublicationUris)
      : Promise.resolve({ data: [] }),
    mentionedDocumentUris.length > 0
      ? supabaseServerClient
          .from("documents")
          .select(`*, documents_in_publications(publications(${PUBLIC_PUBLICATION_COLUMNS}))`)
          .in("uri", mentionedDocumentUris)
      : Promise.resolve({ data: [] }),
  ]);

  return commentMentionNotifications
    .map((notification) => {
      const commentRow = comments?.find((c) => c.uri === notification.data.comment_uri);
      if (!commentRow) return null;
      const commenterDid = new AtUri(commentRow.uri).host;
      const commentData = {
        ...commentRow,
        profile: toNotificationProfile(profiles.get(commenterDid)),
      };

      const mentionedUri = notification.data.mention_type !== "did"
        ? (notification.data as Extract<ExtractNotificationType<"comment_mention">, { mentioned_uri: string }>).mentioned_uri
        : undefined;

      const commenterHandle = didToHandleMap.get(commenterDid) ?? null;

      const mentionedPublication = mentionedUri ? mentionedPublications?.find((p) => p.uri === mentionedUri) : undefined;
      const mentionedDoc = mentionedUri ? mentionedDocuments?.find((d) => d.uri === mentionedUri) : undefined;

      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type: "comment_mention" as const,
        comment_uri: notification.data.comment_uri,
        mention_type: notification.data.mention_type,
        mentioned_uri: mentionedUri,
        commentData,
        commenterHandle,
        mentionedPublication,
        mentionedDocument: mentionedDoc,
        normalizedDocument: normalizeDocumentPreview(commentData.documents?.data, commentData.documents?.uri),
        normalizedPublication: normalizePublicationRecord(
          commentData.documents?.documents_in_publications[0]?.publications?.record,
        ),
        normalizedMentionedPublication: normalizePublicationRecord(mentionedPublication?.record),
        normalizedMentionedDocument: normalizeDocumentPreview(mentionedDoc?.data, mentionedDoc?.uri),
      };
    })
    .filter((n) => n !== null);
}

export type HydratedRecommendNotification = Awaited<
  ReturnType<typeof hydrateRecommendNotifications>
>[0];

async function hydrateRecommendNotifications(notifications: NotificationRow[]) {
  const recommendNotifications = notifications.filter(
    (n): n is NotificationRow & { data: ExtractNotificationType<"recommend"> } =>
      (n.data as NotificationData)?.type === "recommend",
  );

  if (recommendNotifications.length === 0) {
    return [];
  }

  // Fetch recommend data from the database
  const recommendUris = recommendNotifications.map((n) => n.data.recommend_uri);
  const documentUris = recommendNotifications.map((n) => n.data.document_uri);

  const [{ data: recommends }, { data: documents }] = await Promise.all([
    supabaseServerClient
      .from("recommends_on_documents")
      .select("*")
      .in("uri", recommendUris),
    supabaseServerClient
      .from("documents")
      .select(`*, documents_in_publications(publications(${PUBLIC_PUBLICATION_COLUMNS}))`)
      .in("uri", documentUris),
  ]);

  const recommenderDids = Array.from(
    new Set(
      (recommends ?? [])
        .map((r) => r.recommender_did)
        .filter((d): d is string => !!d),
    ),
  );
  const profiles = await getProfiles(recommenderDids);

  return recommendNotifications
    .map((notification) => {
      const recommendRow = recommends?.find((r) => r.uri === notification.data.recommend_uri);
      const document = documents?.find((d) => d.uri === notification.data.document_uri);
      if (!recommendRow || !document) return null;
      const recommendData = {
        ...recommendRow,
        profile: recommendRow.recommender_did
          ? toNotificationProfile(profiles.get(recommendRow.recommender_did))
          : null,
      };
      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type: "recommend" as const,
        recommend_uri: notification.data.recommend_uri,
        document_uri: notification.data.document_uri,
        recommendData,
        document,
        normalizedDocument: normalizeDocumentPreview(document.data, document.uri),
        normalizedPublication: normalizePublicationRecord(
          document.documents_in_publications[0]?.publications?.record,
        ),
      };
    })
    .filter((n) => n !== null);
}

export type HydratedPostReplyNotification = Awaited<
  ReturnType<typeof hydratePostReplyNotifications>
>[0];

export type HydratedPostReplyAcceptedNotification = Awaited<
  ReturnType<typeof hydratePostReplyAcceptedNotifications>
>[0];

function hydratePostReplyNotifications(notifications: NotificationRow[]) {
  return hydrateReplyNotifications(notifications, "post_reply", (r) => r.replier_did);
}

function hydratePostReplyAcceptedNotifications(notifications: NotificationRow[]) {
  return hydrateReplyNotifications(notifications, "post_reply_accepted", (r) => new AtUri(r.subject).host);
}

async function hydrateReplyNotifications<T extends "post_reply" | "post_reply_accepted">(
  notifications: NotificationRow[],
  type: T,
  profileDid: (reply: { replier_did: string; subject: string }) => string,
) {
  type Data = { type: T; reply_uri: string; document_uri: string };
  const replyNotifications = notifications.filter(
    (n): n is NotificationRow & { data: Data } =>
      (n.data as NotificationData)?.type === type,
  );

  if (replyNotifications.length === 0) {
    return [];
  }

  const [{ data: replies }, { data: documents }] = await Promise.all([
    supabaseServerClient
      .from("document_replies")
      .select("uri, replier_did, subject, record, documents!document_replies_document_fkey(uri, data)")
      .in("uri", replyNotifications.map((n) => n.data.reply_uri)),
    supabaseServerClient
      .from("documents")
      .select("uri, data, documents_in_publications(publications(record))")
      .in("uri", replyNotifications.map((n) => n.data.document_uri)),
  ]);
  const profiles = await getProfiles(
    Array.from(new Set((replies ?? []).map(profileDid))),
  );

  return replyNotifications
    .map((notification) => {
      const reply = replies?.find((r) => r.uri === notification.data.reply_uri);
      const document = documents?.find((d) => d.uri === notification.data.document_uri);
      const replyDocument = reply?.documents;
      if (!reply || !document || !replyDocument) return null;
      const normalizedDocument = normalizeDocumentRecord(document.data, document.uri);
      const block = resolveInteractionBlock(
        replyBlocksOf(normalizedDocument),
        (reply.record as PubLeafletInteractionsReply.Record).block,
      );
      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type,
        reply_uri: notification.data.reply_uri,
        document_uri: notification.data.document_uri,
        profile: toNotificationProfile(profiles.get(profileDid(reply))),
        normalizedDocument: previewCopy(document),
        // The reply block it was submitted through
        anchor: interactionBlockAnchor("replies", block?.key),
        normalizedPublication: normalizePublicationRecord(
          document.documents_in_publications[0]?.publications?.record,
        ),
        replyTitle: normalizeDocumentRecord(replyDocument.data, replyDocument.uri)?.title,
      };
    })
    .filter((n) => n !== null);
}

// The block a reply or question came through can sit below the members-only
// delimiter, so its anchor is resolved on the full record and only a cut copy
// is sent.
const previewCopy = (document: { data: unknown; uri: string }) =>
  normalizeDocumentPreview(structuredClone(document.data), document.uri);

export type HydratedPostQuestionNotification = Awaited<
  ReturnType<typeof hydratePostQuestionNotifications>
>[0];
export type HydratedQuestionAnsweredNotification = Awaited<
  ReturnType<typeof hydrateQuestionAnsweredNotifications>
>[0];

// A reader asked a question on the recipient's post: the asker's profile.
function hydratePostQuestionNotifications(notifications: NotificationRow[]) {
  return hydrateQuestionNotifications(notifications, "post_question", (q) => q.asker_did);
}

// An author answered the recipient's question; document_uri is the post it
// was asked on, where the answer shows: the author's profile.
function hydrateQuestionAnsweredNotifications(notifications: NotificationRow[]) {
  return hydrateQuestionNotifications(notifications, "question_answered", (q) => new AtUri(q.subject).host);
}

async function hydrateQuestionNotifications<T extends "post_question" | "question_answered">(
  notifications: NotificationRow[],
  type: T,
  profileDid: (question: { asker_did: string; subject: string }) => string,
) {
  type Data = { type: T; question_uri: string; document_uri: string };
  const matching = notifications.filter(
    (n): n is NotificationRow & { data: Data } =>
      (n.data as NotificationData)?.type === type,
  );
  if (matching.length === 0) return [];

  const [{ data: questions }, { data: documents }] = await Promise.all([
    supabaseServerClient
      .from("document_questions")
      .select("uri, asker_did, subject, record")
      .in("uri", matching.map((n) => n.data.question_uri)),
    supabaseServerClient
      .from("documents")
      .select("uri, data, documents_in_publications(publications(record))")
      .in("uri", matching.map((n) => n.data.document_uri)),
  ]);
  const profiles = await getProfiles(
    Array.from(new Set((questions ?? []).map(profileDid))),
  );

  return matching
    .map((notification) => {
      const question = questions?.find((q) => q.uri === notification.data.question_uri);
      const document = documents?.find((d) => d.uri === notification.data.document_uri);
      if (!question || !document) return null;
      const record = question.record as PubLeafletInteractionsQuestion.Record;
      const normalizedDocument = normalizeDocumentRecord(document.data, document.uri);
      const block = resolveInteractionBlock(
        questionsBlocksOf(normalizedDocument),
        record.block,
      );
      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type,
        question_uri: notification.data.question_uri,
        document_uri: notification.data.document_uri,
        profile: toNotificationProfile(profiles.get(profileDid(question))),
        normalizedDocument: previewCopy(document),
        // The questions block it was asked through
        anchor: interactionBlockAnchor("questions", block?.key),
        normalizedPublication: normalizePublicationRecord(
          document.documents_in_publications[0]?.publications?.record,
        ),
        plaintext: record.plaintext,
        facets: record.facets,
      };
    })
    .filter((n) => n !== null);
}

export type HydratedNewMemberNotification = Awaited<
  ReturnType<typeof hydrateNewMemberNotifications>
>[0];

async function hydrateNewMemberNotifications(notifications: NotificationRow[]) {
  const newMemberNotifications = notifications.filter(
    (n): n is NotificationRow & { data: ExtractNotificationType<"new_member"> } =>
      (n.data as NotificationData)?.type === "new_member",
  );

  if (newMemberNotifications.length === 0) {
    return [];
  }

  const membershipIds = newMemberNotifications.map((n) => n.data.membership_id);
  const { data: memberships } = await supabaseServerClient
    .from("publication_memberships")
    .select(
      "id, identities(atp_did), publication_membership_tiers!publication_memberships_tier_publication_fkey(name), publications(record)",
    )
    .in("id", membershipIds);

  const memberDids = Array.from(
    new Set(
      (memberships ?? [])
        .map((m) => m.identities?.atp_did)
        .filter((d): d is string => !!d),
    ),
  );
  const profiles = await getProfiles(memberDids);

  return newMemberNotifications
    .map((notification) => {
      const membership = memberships?.find(
        (m) => m.id === notification.data.membership_id,
      );
      const memberDid = membership?.identities?.atp_did ?? null;
      return {
        id: notification.id,
        recipient: notification.recipient,
        created_at: notification.created_at,
        type: "new_member" as const,
        publication: notification.data.publication,
        membership_id: notification.data.membership_id,
        tierName: membership?.publication_membership_tiers?.name ?? null,
        profile: memberDid
          ? toNotificationProfile(profiles.get(memberDid))
          : null,
        normalizedPublication: normalizePublicationRecord(
          membership?.publications?.record,
        ),
      };
    });
}

export async function pingIdentityToUpdateNotification(did: string) {
  let channel = supabaseServerClient.channel(`identity.atp_did:${did}`);
  await channel.send({
    type: "broadcast",
    event: "notification",
    payload: { message: "poke" },
  });
  await supabaseServerClient.removeChannel(channel);
}
