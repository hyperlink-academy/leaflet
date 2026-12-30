import type { Metadata } from "next";
import { supabaseServerClient } from "supabase/serverClient";
import { PUBLIC_PUBLICATION_COLUMNS } from "src/utils/publicPublicationColumns";
import { PublishPost } from "./PublishPost";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { getIdentityData } from "actions/getIdentityData";

import { AtpAgent } from "@atproto/api";
import { ReplicacheProvider } from "src/replicache";
import { isUuid } from "src/utils/isUuid";
import { redirect } from "next/navigation";
import { scheduledPostIneligibleReason } from "src/scheduledPosts/eligibility";
import type { ScheduledPost } from "src/scheduledPosts/types";
import { loadReplyTargets } from "src/documentReplies";
import { fallbackProfile } from "src/identity/fallbackProfile";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export const preferredRegion = ["sfo1"];
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

type Props = {
  // this is now a token id not leaflet! Should probs rename
  params: Promise<{ leaflet_id: string }>;
  searchParams: Promise<{
    publication_uri: string;
    title: string;
    description: string;
    entitiesToDelete: string;
  }>;
};
export default async function PublishLeafletPage(props: Props) {
  let leaflet_id = (await props.params).leaflet_id;
  if (!isUuid(leaflet_id)) return null;
  let { data } = await supabaseServerClient
    .from("permission_tokens")
    .select(
      `*,
      permission_token_rights(*),
       leaflets_in_publications(
         *,
         publications(
           ${PUBLIC_PUBLICATION_COLUMNS},
           documents_in_publications(count),
           publication_newsletter_settings(enabled)
         ),
       documents(*)),
       leaflets_to_documents(
         *,
         documents(*)
       ),
       reply_drafts(subject)`,
    )
    .eq("id", leaflet_id)
    .single();
  let rootEntity = data?.root_entity;
  // An email-only draft has its own send flow.
  if (data?.leaflets_in_publications[0]?.email_only)
    redirect(`/${leaflet_id}/email`);

  // Try to find publication from leaflets_in_publications first
  let publication = data?.leaflets_in_publications[0]?.publications;

  // If not found, check if publication_uri is in searchParams
  if (!publication) {
    let pub_uri = (await props.searchParams).publication_uri;
    if (pub_uri) {
      let { data: pubData } = await supabaseServerClient
        .from("publications")
        .select(
          `${PUBLIC_PUBLICATION_COLUMNS}, documents_in_publications(count), publication_newsletter_settings(enabled)`,
        )
        .eq("uri", decodeURIComponent(pub_uri))
        .single();
      publication = pubData;
    }
  }

  // Check basic data requirements
  if (!data || !rootEntity)
    return (
      <div>
        missing something
        <pre>{JSON.stringify(data, undefined, 2)}</pre>
      </div>
    );

  let identity = await getIdentityData();
  if (!identity || !identity.atp_did) return null;

  // Get title and description from either source
  let title =
    data.leaflets_in_publications[0]?.title ||
    data.leaflets_to_documents[0]?.title ||
    decodeURIComponent((await props.searchParams).title || "");
  let description =
    data.leaflets_in_publications[0]?.description ||
    data.leaflets_to_documents[0]?.description ||
    decodeURIComponent((await props.searchParams).description || "");

  let agent = new AtpAgent({ service: "https://public.api.bsky.app" });
  let newsletterEnabled =
    !!publication?.uri &&
    !!publication.publication_newsletter_settings?.enabled;
  // When publishing to a publication, the Bluesky post is created in the
  // publication owner's PDS, so the preview should show the owner's identity.
  let publicationOwnerDid = publication?.identity_did;
  // Only fetch the owner profile separately when the owner is someone other
  // than the viewer; when they're the same DID we reuse the viewer profile
  // (ShareOptions falls back to `publicationOwnerProfile ?? viewerProfile`).
  let shouldFetchOwnerProfile =
    !!publicationOwnerDid && publicationOwnerDid !== identity.atp_did;
  let [
    viewerProfile,
    publicationOwnerProfile,
    subscriberCount,
    replyTargets,
    scheduling,
  ] = await Promise.all([
    agent
      .getProfile({ actor: identity.atp_did })
      .then((res) => res.data)
      .catch(() => fallbackProfile(identity.atp_did!)),
    shouldFetchOwnerProfile
      ? agent
          .getProfile({ actor: publicationOwnerDid! })
          .then((res) => res.data)
          .catch(() => fallbackProfile(publicationOwnerDid!))
      : Promise.resolve(undefined),
    newsletterEnabled
      ? supabaseServerClient
          .from("publication_email_subscribers")
          .select("*", { count: "exact", head: true })
          .eq("publication", publication!.uri)
          .eq("state", "confirmed")
          .then(({ count }) => count ?? 0)
      : Promise.resolve(undefined),
    loadReplyTargets({ draftSubject: data.reply_drafts?.subject }, null),
    loadSchedulingOptions({
      leaflet_id,
      publication_uri: publication?.uri,
      published: !!data.leaflets_in_publications[0]?.doc,
    }),
  ]);

  // Parse entitiesToDelete from URL params
  let searchParams = await props.searchParams;
  let entitiesToDelete: string[] = [];
  try {
    if (searchParams.entitiesToDelete) {
      entitiesToDelete = JSON.parse(
        decodeURIComponent(searchParams.entitiesToDelete),
      );
    }
  } catch (e) {
    // If parsing fails, just use empty array
  }

  // Check if a draft record exists (either in a publication or standalone)
  let hasDraft =
    data.leaflets_in_publications.length > 0 ||
    data.leaflets_to_documents.length > 0;

  return (
    <ReplicacheProvider
      rootEntity={rootEntity}
      token={data}
      name={rootEntity}
      initialFacts={[]}
    >
      <PublishPost
        leaflet_id={leaflet_id}
        root_entity={rootEntity}
        viewerProfile={viewerProfile}
        publicationOwnerProfile={publicationOwnerProfile}
        publicationOwnerDid={publicationOwnerDid ?? undefined}
        title={title}
        description={description}
        publication_uri={publication?.uri}
        pubRecord={normalizePublicationRecord(publication?.record)}
        posts_in_pub={publication?.documents_in_publications[0]?.count}
        newsletter_enabled={newsletterEnabled}
        subscriberCount={subscriberCount}
        entitiesToDelete={entitiesToDelete}
        hasDraft={hasDraft}
        scheduling={scheduling}
        replyTargets={replyTargets}
      />
    </ReplicacheProvider>
  );
}

// Scheduling applies to a publication's unpublished drafts.
async function loadSchedulingOptions(args: {
  leaflet_id: string;
  publication_uri: string | undefined;
  published: boolean;
}) {
  if (!args.publication_uri || args.published) return undefined;
  let [{ data: existing }, ineligibleReason] = await Promise.all([
    supabaseServerClient
      .from("publication_scheduled_posts")
      .select()
      .eq("leaflet", args.leaflet_id)
      .maybeSingle(),
    scheduledPostIneligibleReason(args.publication_uri),
  ]);
  return {
    existing: existing as ScheduledPost | null,
    ineligibleReason,
  };
}
