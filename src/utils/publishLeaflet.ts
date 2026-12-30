import { revalidateDocumentPaths } from "src/utils/revalidatePublication";
import { restoreOAuthSession, OAuthSessionError } from "src/atproto-oauth";
import {
  AtpBaseClient,
  PubLeafletBlocksBskyPost,
  PubLeafletBlocksText,
  PubLeafletBlocksTable,
  PubLeafletContent,
  PubLeafletDocument,
  PubLeafletRichtextFacet,
  SiteStandardDocument,
} from "lexicons/api";
import { TID } from "@atproto/common";
import { supabaseServerClient } from "supabase/serverClient";
import { requestAccountReview } from "src/review/request";
import { blockedAmong, DISPUTE_EMAIL } from "src/review/blocked";
import { isConfirmedContributor } from "src/contributorPermissions";
import { scanIndexLocal } from "src/replicache/utils";
import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { BlobRef } from "@atproto/lexicon";
import { AtUri } from "@atproto/syntax";
import { Json } from "supabase/database.types";
import type { PubLeafletPublication } from "lexicons/api";
import { processBlocksToPages } from "src/utils/factsToPagesRecord";
import { pageBlocksInOrder } from "src/utils/pageBlocksInOrder";
import {
  BLOB_UPLOAD_TIMEOUT_MS,
  errorText,
  extractThemeFromFacts,
  IMAGE_FETCH_TIMEOUT_MS,
  makePublishUploadHooks,
  PublishImageError,
} from "src/utils/publishHelpers";
import { documentRecordForPDS } from "src/utils/documentRecordForPDS";
import { compressCoverImage } from "src/utils/compressCoverImage";
import { makeGatedImageStore } from "src/utils/gatedDocumentImages";
import {
  getFirstPageMembersDelimiter,
  pageHasMembersDelimiter,
} from "src/membership";
import {
  getDocumentPages,
  normalizeDocumentRecord,
  type NormalizedDocument,
} from "src/utils/normalizeRecords";
import {
  Notification,
  pingIdentityToUpdateNotification,
} from "src/notifications";
import { v7 } from "uuid";
import {
  isDocumentCollection,
  isPublicationCollection,
  getDocumentType,
} from "src/utils/collectionHelpers";
import { inngest } from "app/api/inngest/client";
import { withPublishLock } from "src/utils/publishLock";
import { createReplyRecord, subjectReplyBlock } from "src/documentReplies";
import { submissionsClosed } from "src/submissionsClose";
import { submissionAudienceError } from "src/questionsBlocks";
import { cutPublishVersion } from "src/versioning/cutPublishVersion";
import { loggedFetchHandler } from "src/utils/loggedFetchHandler";
import { XRPCError } from "@atproto/xrpc";

export type PublishError =
  | OAuthSessionError
  // Another publish of the same leaflet is still running (double submit, a
  // second tab); the caller should wait for that one rather than retry.
  | { type: "publish_in_progress"; message: string }
  | { type: "publish_failed"; message: string };

export type PublishResult =
  | {
      success: true;
      rkey: string;
      uri: string;
      record: SiteStandardDocument.Record;
      // False when this publish updated an already-published document.
      firstPublish: boolean;
      blocks: number;
      // Set when this publish submitted the post as a reply to `subject`.
      reply?: { uri: string; subject: string; document: string };
    }
  | { success: false; error: PublishError };

export type PublishLeafletArgs = {
  root_entity: string;
  publication_uri?: string;
  leaflet_id: string;
  title?: string;
  description?: string;
  tags?: string[];
  entitiesToDelete?: string[];
  publishedAt?: string;
  postPreferences?: {
    showInDiscover?: boolean;
    showComments?: boolean;
    showMentions?: boolean;
    showRecommends?: boolean;
  } | null;
  sendEmail?: boolean;
  // Whether this post appears in Discover and aggregated feeds. Undefined keeps
  // what the draft or the already-published record says; pass false (e.g. a
  // "quiet" publish) to opt the document's own record out of those feeds.
  showInDiscover?: boolean;
  // Record key for a first publish. Defaults to a fresh TID; an update always
  // keeps the existing document's rkey.
  rkey?: string;
};

// Publish a draft leaflet as a document record, acting as `actorDid`. This is
// the trust boundary's inside: callers must have already established that the
// actor may publish this leaflet (the server action checks the signed-in user;
// admin tooling acts as the publication owner).
export async function publishLeaflet(
  args: PublishLeafletArgs & { actorDid: string },
): Promise<PublishResult> {
  let result = await withPublishLock(args.leaflet_id, () =>
    publishLogged(args),
  );
  if (!result.acquired)
    return {
      success: false,
      error: {
        type: "publish_in_progress",
        message: "This post is already being published. Hang on a moment!",
      },
    };
  return result.value;
}

// One summary line per publish, and a PDS rejection (already logged in
// detail by loggedFetchHandler) becomes a publish_failed result that tells
// the author the same thing.
async function publishLogged(
  args: PublishLeafletArgs & { actorDid: string },
): Promise<PublishResult> {
  const started = Date.now();
  const ids = {
    leaflet_id: args.leaflet_id,
    publication_uri: args.publication_uri,
    actorDid: args.actorDid,
  };
  try {
    const result = await publish(args);
    console.log(
      `[publish] ${result.success ? "ok" : `failed: ${result.error.type}`}`,
      {
        ...ids,
        durationMs: Date.now() - started,
        ...(result.success
          ? { uri: result.uri }
          : { message: result.error.message }),
      },
    );
    return result;
  } catch (e) {
    console.error("[publish] threw", {
      ...ids,
      durationMs: Date.now() - started,
      error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
    });
    if (e instanceof PublishImageError)
      return {
        success: false,
        error: { type: "publish_failed", message: e.message },
      };
    if (e instanceof XRPCError)
      return {
        success: false,
        error: {
          type: "publish_failed",
          message: `Your PDS didn't accept this (${e.status} ${e.error}: ${e.message}). Please try again!`,
        },
      };
    throw e;
  }
}

async function publish({
  actorDid,
  root_entity,
  publication_uri,
  leaflet_id,
  title,
  description,
  tags,
  entitiesToDelete,
  publishedAt,
  postPreferences,
  sendEmail = true,
  showInDiscover,
  rkey: requestedRkey,
}: PublishLeafletArgs & { actorDid: string }): Promise<PublishResult> {
  // Check if we're publishing to a publication or standalone, and figure out
  // whose PDS the record will live in. For publications, the record always
  // lives in the publication owner's PDS, so contributors publish using the
  // owner's restored OAuth session.
  let draft: any = null;
  let existingDocUri: string | null = null;
  let pdsDid = actorDid;

  if (publication_uri) {
    let { data, error } = await supabaseServerClient
      .from("publications")
      .select("*, leaflets_in_publications(*, documents(*))")
      .eq("uri", publication_uri)
      .eq("leaflets_in_publications.leaflet", leaflet_id)
      .single();
    if (error) console.error("[publish] publication lookup failed", error);

    if (!data) throw new Error("No draft or not publisher");

    let isOwner = data.identity_did === actorDid;
    if (!isOwner && !(await isConfirmedContributor(publication_uri, actorDid)))
      throw new Error("No draft or not publisher");

    pdsDid = data.identity_did!;
    draft = data.leaflets_in_publications[0];
    if (draft?.email_only)
      return {
        success: false,
        error: {
          type: "publish_failed",
          message: "This draft is an email, it can't be published as a post.",
        },
      };
    existingDocUri = draft?.doc;
  } else {
    // Publishing standalone - use leaflets_to_documents
    let { data } = await supabaseServerClient
      .from("leaflets_to_documents")
      .select("*, documents(*)")
      .eq("leaflet", leaflet_id)
      .single();
    draft = data;
    existingDocUri = draft?.document;

    // If updating an existing document, verify the current user is the owner
    if (existingDocUri) {
      let docOwner = new AtUri(existingDocUri).host;
      if (docOwner !== actorDid) {
        return {
          success: false,
          error: {
            type: "oauth_session_expired" as const,
            message: "Not the document owner",
            did: actorDid,
          },
        };
      }
    }
  }

  if ((await blockedAmong([actorDid, pdsDid])).size > 0)
    return {
      success: false,
      error: {
        type: "publish_failed",
        message: `Publishing is turned off for this account. If you think that's a mistake, write to ${DISPUTE_EMAIL}.`,
      },
    };

  // Restore the OAuth session of the PDS that will host the record.
  // For publications this is the owner; for standalone docs this is the
  // current user. If a contributor is publishing and the owner is signed
  // out, this surfaces a clear "owner needs to sign in again" error.
  const sessionResult = await restoreOAuthSession(pdsDid);
  if (!sessionResult.ok) {
    return { success: false, error: sessionResult.error };
  }
  let credentialSession = sessionResult.value;
  let agent = new AtpBaseClient(
    loggedFetchHandler(credentialSession, {
      leaflet_id,
      publication_uri,
      actorDid,
    }),
  );

  // Heuristic: Remove title entities if this is the first time publishing
  // (when coming from a standalone leaflet with entitiesToDelete passed in)
  if (entitiesToDelete && entitiesToDelete.length > 0 && !existingDocUri) {
    await supabaseServerClient
      .from("entities")
      .delete()
      .in("id", entitiesToDelete);
  }

  let [{ data }, { data: replyDraft }] = await Promise.all([
    supabaseServerClient.rpc("get_facts", { root: root_entity }),
    supabaseServerClient
      .from("reply_drafts")
      .select("subject, block")
      .eq("leaflet", leaflet_id)
      .maybeSingle(),
  ]);
  let facts = (data as unknown as Fact<Attribute>[]) || [];

  // Determine the rkey early: it's the record's path field and it scopes the
  // publish-owned storage for members-only images.
  const rkey = existingDocUri
    ? new AtUri(existingDocUri).rkey
    : requestedRkey || TID.nextStr();
  const gatedImages = publication_uri
    ? makeGatedImageStore({ did: credentialSession.did!, rkey })
    : undefined;

  const normalizedDoc = normalizeDocumentRecord(draft?.documents?.data);
  // Feeds and sort orders choke on unparseable dates, so only accept a
  // publishedAt that parses.
  const isValidDate = (v: string | undefined) =>
    !!v && !isNaN(new Date(v).getTime());
  const resolvedPublishedAt =
    [publishedAt, normalizedDoc?.publishedAt].find(isValidDate) ||
    new Date().toISOString();

  let { pages } = await processBlocksToPages({
    facts,
    root_entity,
    publishedAt: resolvedPublishedAt,
    hooks: makePublishUploadHooks(agent, credentialSession.did!, {
      gatedImages,
    }),
  });

  let existingRecord: Partial<SiteStandardDocument.Record> = {};
  if (normalizedDoc) {
    // When reading existing data, use normalized format to extract fields
    // The theme is preserved in NormalizedDocument for backward compatibility
    existingRecord = {
      publishedAt: normalizedDoc.publishedAt,
      title: normalizedDoc.title,
      description: normalizedDoc.description,
      tags: normalizedDoc.tags,
      coverImage: normalizedDoc.coverImage,
      theme: normalizedDoc.theme,
      bskyPostRef: normalizedDoc.bskyPostRef,
    };
  }

  // Resolve preferences: explicit param > draft DB value
  const { showInDiscover: draftShowInDiscover, ...basePreferences } =
    (postPreferences ?? draft?.preferences ?? {}) as NonNullable<
      PublishLeafletArgs["postPreferences"]
    >;
  // The Discover opt-out is baked into the record itself (rather than a DB-only
  // flag) so it survives the appview re-indexing the record from the firehose.
  // A caller that doesn't say (the editor's Update button) keeps the draft's
  // choice, or failing that the published record's, so an update never
  // silently re-lists a quietly published post.
  const hideFromDiscover =
    (showInDiscover ??
      draftShowInDiscover ??
      normalizedDoc?.preferences?.showInDiscover) === false;
  // Records only carry the preferences the author set; the lexicon's defaults
  // fill in the rest, so the generated type's required fields are cast away.
  const preferences = (hideFromDiscover
    ? { ...basePreferences, showInDiscover: false }
    : Object.keys(basePreferences).length > 0
      ? basePreferences
      : undefined) as Partial<PubLeafletPublication.Preferences> as
    | PubLeafletPublication.Preferences
    | undefined;

  // Gather contributors from the draft so the published record records its
  // multi-contributor byline. Only relevant for publication documents, and only
  // written to the site.standard.document record.
  let contributors: SiteStandardDocument.Contributor[] = [];
  if (publication_uri) {
    // Credit whoever published in the byline.
    await supabaseServerClient
      .from("leaflet_contributors")
      .upsert(
        { leaflet: leaflet_id, contributor_did: actorDid },
        { onConflict: "leaflet,contributor_did", ignoreDuplicates: true },
      );
    let { data: contributorRows } = await supabaseServerClient
      .from("leaflet_contributors")
      .select("contributor_did")
      .eq("leaflet", leaflet_id)
      .order("created_at", { ascending: true });
    contributors =
      contributorRows?.map((c) => ({ did: c.contributor_did })) ?? [];
  }

  // Extract theme for standalone documents (not for publications). Only keep
  // it if at least one property beyond the showPageBackground default is set.
  let theme: PubLeafletPublication.Theme | undefined;
  if (!publication_uri) {
    let extracted = await extractThemeFromFacts(facts, root_entity, agent);
    if (
      Object.keys(extracted).length > 1 ||
      extracted.showPageBackground !== true
    )
      theme = extracted;
  }

  let coverImageBlob: BlobRef | undefined;
  {
    let scan = scanIndexLocal(facts);
    let coverRef = scan.eav(root_entity, "root/cover-image")[0];
    let [imageData] = coverRef
      ? scan.eav(coverRef.data.value, "block/image")
      : [];
    if (imageData) {
      let started = Date.now();
      let step = "fetch";
      let bytes: number | undefined;
      try {
        let imageResponse = await fetch(imageData.data.src, {
          signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
        });
        if (imageResponse.status === 200) {
          let binary = await imageResponse.blob();
          bytes = binary.size;
          step = "compress";
          let cover = await compressCoverImage(
            Buffer.from(await binary.arrayBuffer()),
            binary.type,
          );
          bytes = cover.data.length;
          step = "uploadBlob";
          let blob = await agent.com.atproto.repo.uploadBlob(cover.data, {
            headers: { "Content-Type": cover.mimeType },
            signal: AbortSignal.timeout(BLOB_UPLOAD_TIMEOUT_MS),
          });
          coverImageBlob = blob.data.blob;
        } else
          console.error(
            "[publish] cover image fetch failed",
            imageData.data.src,
            imageResponse.status,
          );
      } catch (e) {
        console.error("[publish] cover image step failed", {
          step,
          src: imageData.data.src,
          did: credentialSession.did,
          bytes,
          elapsedMs: Date.now() - started,
          error: errorText(e),
        });
        throw e;
      }
    }
  }

  // Determine the collection to use - preserve existing schema if updating
  const existingCollection = existingDocUri
    ? new AtUri(existingDocUri).collection
    : undefined;
  const documentType = getDocumentType(existingCollection);

  // Resolve fields: use new values if provided, otherwise preserve existing
  const resolvedDescription =
    description !== undefined ? description : existingRecord.description;
  const resolvedTags = tags !== undefined ? tags : existingRecord.tags;
  const resolvedCoverImage = coverImageBlob ?? existingRecord.coverImage;
  const previousDelimiter = normalizedDoc
    ? getFirstPageMembersDelimiter(getDocumentPages(normalizedDoc))
    : null;
  const previousWiderReleaseAt = previousDelimiter?.widerReleaseAt;
  // An early access that has been released can't be rescheduled, so the gate
  // keeps its released date and audience whatever the draft's timeline says.
  // A gate switched to Unlock Content has no widerReleaseAt and gates again.
  const delimiter = getFirstPageMembersDelimiter(pages);
  if (
    delimiter?.widerReleaseAt &&
    previousDelimiter &&
    typeof previousWiderReleaseAt === "string" &&
    new Date(previousWiderReleaseAt).getTime() <= Date.now()
  ) {
    delimiter.widerReleaseAt = previousWiderReleaseAt;
    delimiter.widerReleaseAudience = previousDelimiter.widerReleaseAudience;
  }
  const widerReleaseAt = publication_uri
    ? delimiter?.widerReleaseAt
    : undefined;

  // Create record based on the document type
  let record: PubLeafletDocument.Record | SiteStandardDocument.Record;
  // The record we persist locally always holds the fully-inflated content; when
  // we offload pages to a blob, recordForPDS gets a shrunk copy below.
  let recordForPDS: PubLeafletDocument.Record | SiteStandardDocument.Record;

  if (documentType === "site.standard.document") {
    // site.standard.document format
    // For standalone docs, use HTTPS URL; for publication docs, use the publication AT-URI
    const siteUri =
      publication_uri || `https://leaflet.pub/p/${credentialSession.did}`;

    const siteRecord: SiteStandardDocument.Record = {
      $type: "site.standard.document",
      title: title || "",
      site: siteUri,
      // A standalone post is only served at its rkey; a publication's posts keep
      // whatever path they were published at.
      path: (publication_uri && normalizedDoc?.path) || "/" + rkey,
      publishedAt: resolvedPublishedAt,
      ...(resolvedDescription !== undefined && {
        description: resolvedDescription,
      }),
      ...(resolvedTags !== undefined && { tags: resolvedTags }),
      ...(resolvedCoverImage && { coverImage: resolvedCoverImage }),
      ...(existingRecord.bskyPostRef && {
        bskyPostRef: existingRecord.bskyPostRef,
      }),
      // Include theme for standalone documents (not for publication documents)
      ...(!publication_uri && theme && { theme }),
      ...(contributors.length > 0 && { contributors }),
      ...(preferences && {
        preferences: {
          $type: "pub.leaflet.publication#preferences" as const,
          ...preferences,
        },
      }),
      content: {
        $type: "pub.leaflet.content" as const,
        pages,
      },
    };
    record = siteRecord;

    recordForPDS = await documentRecordForPDS(siteRecord, agent);
  } else {
    // pub.leaflet.document format (legacy)
    record = {
      $type: "pub.leaflet.document",
      author: credentialSession.did!,
      ...(publication_uri && { publication: publication_uri }),
      ...(theme && { theme }),
      ...(preferences && {
        preferences: {
          $type: "pub.leaflet.publication#preferences" as const,
          ...preferences,
        },
      }),
      title: title || "",
      description: resolvedDescription || "",
      ...(resolvedTags !== undefined && { tags: resolvedTags }),
      ...(resolvedCoverImage && { coverImage: resolvedCoverImage }),
      ...(existingRecord.bskyPostRef && {
        postRef: existingRecord.bskyPostRef,
      }),
      pages,
      publishedAt: resolvedPublishedAt,
    } satisfies PubLeafletDocument.Record;
    recordForPDS = await documentRecordForPDS(record, agent);
  }

  let { data: result } = await agent.com.atproto.repo.putRecord({
    rkey,
    repo: credentialSession.did!,
    collection: recordForPDS.$type,
    record: recordForPDS,
    validate: false, //TODO publish the lexicon so we can validate!
  });

  // Link the record to the draft. A link write that fails silently leaves a
  // published post the draft doesn't know about, and the next publish would
  // mint a second one — so every write is checked, and a first publish whose
  // link failed removes the record again so nothing is left behind.
  let linkError = (
    await supabaseServerClient.from("documents").upsert({
      uri: result.uri,
      data: record as unknown as Json,
      indexed: true,
    })
  ).error;

  if (!linkError && publication_uri) {
    let results = await Promise.all([
      supabaseServerClient.from("documents_in_publications").upsert({
        publication: publication_uri,
        document: result.uri,
        members_only: pageHasMembersDelimiter(pages[0]),
      }),
      supabaseServerClient.from("leaflets_in_publications").upsert({
        doc: result.uri,
        leaflet: leaflet_id,
        publication: publication_uri,
        title: title,
        description: description,
        tags: resolvedTags ?? [],
        preferences: (preferences ?? null) as Json,
      }),
    ]);
    linkError = results.find((r) => r.error)?.error ?? null;
  } else if (!linkError) {
    linkError = (
      await supabaseServerClient.from("leaflets_to_documents").upsert({
        leaflet: leaflet_id,
        document: result.uri,
        title: title || "",
        description: description || "",
        tags: resolvedTags ?? [],
        preferences: (preferences ?? null) as Json,
      })
    ).error;
  }

  if (linkError) {
    console.error("Failed to link published document to draft", linkError);
    if (!existingDocUri) {
      await agent.com.atproto.repo
        .deleteRecord({
          repo: credentialSession.did!,
          collection: recordForPDS.$type,
          rkey,
        })
        .catch(console.error);
    }
    return {
      success: false,
      error: {
        type: "publish_failed",
        message: "We couldn't save this post. Please try again!",
      },
    };
  }

  // A published post has no use for a schedule: this is how a scheduled
  // publish finishes, and how publishing by hand ahead of time cancels one.
  if (publication_uri)
    await supabaseServerClient
      .from("publication_scheduled_posts")
      .delete()
      .eq("leaflet", leaflet_id);

  if (!publication_uri) {
    // Heuristic: Remove title entities if this is the first time publishing standalone
    // (when entitiesToDelete is provided and there's no existing document)
    if (entitiesToDelete && entitiesToDelete.length > 0 && !existingDocUri) {
      await supabaseServerClient
        .from("entities")
        .delete()
        .in("id", entitiesToDelete);
    }
  }

  await cutPublishVersion({
    tokenId: leaflet_id,
    rootEntity: root_entity,
    authorDid: actorDid,
    firstPublish: !existingDocUri,
  });

  // GC publish-owned copies of gated images this publish no longer references
  // (all of them when the delimiter was removed). Best-effort — the publish
  // itself has already succeeded.
  if (gatedImages) await gatedImages.removeStale().catch(console.error);

  // A draft started from another post's reply block submits itself as a
  // reply once it's published. Best-effort: the post is already live, and
  // the author can still submit it by hand from the reply block.
  let createdReply:
    | { uri: string; subject: string; document: string }
    | undefined;

  let replyAllowed =
    !!replyDraft &&
    (await replyDraftAllowed(replyDraft, credentialSession.did!).catch((e) => {
      console.error("[publish] reply block check failed", e);
      return false;
    }));
  if (replyDraft && replyAllowed) {
    const reply = await createReplyRecord({
      did: credentialSession.did!,
      subject: replyDraft.subject,
      block: replyDraft.block ?? undefined,
      document: result.uri,
      agent,
    }).catch((e) => {
      console.error("[publish] reply record failed", e);
      return null;
    });
    if (reply?.ok) {
      await supabaseServerClient
        .from("reply_drafts")
        .delete()
        .eq("leaflet", leaflet_id);
      if (reply.value.created)
        createdReply = {
          uri: reply.value.uri,
          subject: replyDraft.subject,
          document: result.uri,
        };
    } else if (reply)
      console.error("[publish] reply record failed", reply.error);
  }

  // Create notifications for mentions (only on first publish)
  if (!existingDocUri) {
    await createMentionNotifications(
      result.uri,
      record,
      credentialSession.did!,
    );
  }

  // On first publish to a newsletter-enabled pub, claim the post's send slot.
  // The composite PK on publication_post_sends is the real idempotency guard —
  // ignoreDuplicates makes re-publishes and concurrent runs a no-op. Claiming
  // the slot even when not sending (status "skipped") is also what stops the
  // firehose-driven broadcast in sync_document_metadata from emailing a post the
  // author opted out of: it finds the row already present and skips.
  if (publication_uri && !existingDocUri) {
    const { data: settings } = await supabaseServerClient
      .from("publication_newsletter_settings")
      .select("enabled")
      .eq("publication", publication_uri)
      .maybeSingle();
    if (settings?.enabled) {
      const { data: inserted } = await supabaseServerClient
        .from("publication_post_sends")
        .upsert(
          {
            publication: publication_uri,
            document: result.uri,
            status: sendEmail ? "pending" : "skipped",
          },
          { onConflict: "publication,document", ignoreDuplicates: true },
        )
        .select();
      if (sendEmail && inserted && inserted.length > 0) {
        await inngest.send({
          name: "newsletter/post.send.requested",
          data: {
            publication_uri,
            document_uri: result.uri,
            root_entity,
          },
        });
      }
    }
  }

  // Only a new or changed wider-release time is scheduled: republishing an unchanged
  // post must not queue a second wider-release email, and a run whose time no longer
  // matches the record bails when it wakes.
  if (
    publication_uri &&
    typeof widerReleaseAt === "string" &&
    widerReleaseAt !== previousWiderReleaseAt
  ) {
    // The post is already live, so a failure to schedule is logged rather
    // than reported as a failed publish. The gate itself still widens on
    // time; only the cache refresh, PDS copy and release emails are missed.
    try {
      await inngest.send({
        name: "post/wider_release.scheduled",
        data: {
          publication_uri,
          document_uri: result.uri,
          wider_release_at: widerReleaseAt,
        },
      });
    } catch (e) {
      console.error("[publish] scheduling wider release failed", {
        document_uri: result.uri,
        wider_release_at: widerReleaseAt,
        error: e,
      });
    }
  }

  await requestAccountReview(credentialSession.did!, "document.published");

  // Runs after the documents/join-row writes above so the re-render reads the
  // record this publish just wrote — including the title and description that
  // the post's page metadata is built from.
  await revalidateDocumentPaths(result.uri);

  return {
    success: true,
    rkey,
    uri: result.uri,
    record: JSON.parse(JSON.stringify(record)),
    firstPublish: !existingDocUri,
    reply: createdReply,
    blocks: pages.reduce((n, p) => n + p.blocks.length, 0),
  };
}

/**
 * Extract mentions from a published document and create notifications
 */
async function createMentionNotifications(
  documentUri: string,
  record: PubLeafletDocument.Record | SiteStandardDocument.Record,
  authorDid: string,
) {
  const mentionedDids = new Set<string>();
  const mentionedPublications = new Map<string, string>(); // Map of DID -> publication URI
  const mentionedDocuments = new Map<string, string>(); // Map of DID -> document URI
  const embeddedBskyPosts = new Map<string, string>(); // Map of author DID -> post URI

  // Extract pages from either format
  let pages: PubLeafletContent.Main["pages"] | undefined;
  if (record.$type === "site.standard.document") {
    const content = record.content;
    if (content && PubLeafletContent.isMain(content)) {
      pages = content.pages;
    }
  } else {
    pages = record.pages;
  }

  if (!pages) return;

  const allBlocks = pages.flatMap((page) =>
    pageBlocksInOrder(page).map((b) => b.block.block),
  );

  // Extract mentions from all text blocks and embedded Bluesky posts
  for (const block of allBlocks) {
    // Check for embedded Bluesky posts
    if (PubLeafletBlocksBskyPost.isMain(block)) {
      const bskyPostUri = block.postRef.uri;
      // Extract the author DID from the post URI (at://did:xxx/app.bsky.feed.post/xxx)
      const postAuthorDid = new AtUri(bskyPostUri).host;
      if (postAuthorDid !== authorDid) {
        embeddedBskyPosts.set(postAuthorDid, bskyPostUri);
      }
    }

    const textBlocks = PubLeafletBlocksText.isMain(block)
      ? [block]
      : PubLeafletBlocksTable.isMain(block)
        ? block.rows.flatMap((row) => row.cells)
        : [];
    for (const textBlock of textBlocks) {
      if (textBlock.facets) {
        for (const facet of textBlock.facets) {
          for (const feature of facet.features) {
            // Check for DID mentions
            if (PubLeafletRichtextFacet.isDidMention(feature)) {
              if (feature.did !== authorDid) {
                mentionedDids.add(feature.did);
              }
            }
            // Check for AT URI mentions (publications and documents)
            if (PubLeafletRichtextFacet.isAtMention(feature)) {
              const uri = new AtUri(feature.atURI);

              if (isPublicationCollection(uri.collection)) {
                // Get the publication owner's DID
                const { data: publication } = await supabaseServerClient
                  .from("publications")
                  .select("identity_did")
                  .eq("uri", feature.atURI)
                  .single();

                if (publication && publication.identity_did !== authorDid) {
                  mentionedPublications.set(
                    publication.identity_did,
                    feature.atURI,
                  );
                }
              } else if (isDocumentCollection(uri.collection)) {
                // Get the document owner's DID
                const { data: document } = await supabaseServerClient
                  .from("documents")
                  .select("uri, data")
                  .eq("uri", feature.atURI)
                  .single();

                if (document) {
                  const normalizedMentionedDoc = normalizeDocumentRecord(
                    document.data,
                  );
                  // Get the author from the document URI (the DID is the host part)
                  const mentionedUri = new AtUri(feature.atURI);
                  const docAuthor = mentionedUri.host;
                  if (normalizedMentionedDoc && docAuthor !== authorDid) {
                    mentionedDocuments.set(docAuthor, feature.atURI);
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // Create notifications for DID mentions
  for (const did of mentionedDids) {
    const notification: Notification = {
      id: v7(),
      recipient: did,
      data: {
        type: "mention",
        document_uri: documentUri,
        mention_type: "did",
      },
    };
    await supabaseServerClient.from("notifications").insert(notification);
    await pingIdentityToUpdateNotification(did);
  }

  // Create notifications for publication mentions
  for (const [recipientDid, publicationUri] of mentionedPublications) {
    const notification: Notification = {
      id: v7(),
      recipient: recipientDid,
      data: {
        type: "mention",
        document_uri: documentUri,
        mention_type: "publication",
        mentioned_uri: publicationUri,
      },
    };
    await supabaseServerClient.from("notifications").insert(notification);
    await pingIdentityToUpdateNotification(recipientDid);
  }

  // Create notifications for document mentions
  for (const [recipientDid, mentionedDocUri] of mentionedDocuments) {
    const notification: Notification = {
      id: v7(),
      recipient: recipientDid,
      data: {
        type: "mention",
        document_uri: documentUri,
        mention_type: "document",
        mentioned_uri: mentionedDocUri,
      },
    };
    await supabaseServerClient.from("notifications").insert(notification);
    await pingIdentityToUpdateNotification(recipientDid);
  }

  // Create notifications for embedded Bluesky posts (only if the author has a Leaflet account)
  if (embeddedBskyPosts.size > 0) {
    // Check which of the Bluesky post authors have Leaflet accounts
    const { data: identities } = await supabaseServerClient
      .from("identities")
      .select("atp_did")
      .in("atp_did", Array.from(embeddedBskyPosts.keys()));

    const leafletUserDids = new Set(identities?.map((i) => i.atp_did) ?? []);

    for (const [postAuthorDid, bskyPostUri] of embeddedBskyPosts) {
      // Only notify if the post author has a Leaflet account
      if (leafletUserDids.has(postAuthorDid)) {
        const notification: Notification = {
          id: v7(),
          recipient: postAuthorDid,
          data: {
            type: "bsky_post_embed",
            document_uri: documentUri,
            bsky_post_uri: bskyPostUri,
          },
        };
        await supabaseServerClient.from("notifications").insert(notification);
        await pingIdentityToUpdateNotification(postAuthorDid);
      }
    }
  }
}

async function replyDraftAllowed(
  draft: { subject: string; block: string | null },
  did: string,
) {
  let block = await subjectReplyBlock(draft.subject, draft.block);
  if (!block || submissionsClosed(block.closesAt)) return false;
  return !(await submissionAudienceError(
    supabaseServerClient,
    draft.subject,
    did,
    block,
  ));
}
