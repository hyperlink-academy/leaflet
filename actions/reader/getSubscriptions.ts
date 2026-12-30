"use server";

import { PUBLIC_PUBLICATION_COLUMNS } from "src/utils/publicPublicationColumns";
import { AtpAgent } from "@atproto/api";
import { ProfileViewDetailed } from "@atproto/api/dist/client/types/app/bsky/actor/defs";
import { getAuthIdentity } from "src/auth";
import { Json } from "supabase/database.types";
import { supabaseServerClient } from "supabase/serverClient";
import { idResolver } from "src/identity";
import { Cursor } from "./getReaderFeed";
import {
  normalizePublicationRecord,
  type NormalizedPublication,
} from "src/utils/normalizeRecords";
import { standardPublicationLookup } from "src/utils/preferStandardPublications";
import { standardPublicationUri } from "src/utils/standardPublicationUri";

export async function getSubscriptions(
  did?: string | null,
  cursor?: Cursor | null,
): Promise<{
  nextCursor: null | Cursor;
  subscriptions: PublicationSubscription[];
}> {
  // If no DID provided, use logged-in user's DID
  const viewerDid = (await getAuthIdentity())?.atp_did;
  const identity = did || viewerDid;
  if (!identity) return { subscriptions: [], nextCursor: null };

  let query = supabaseServerClient
    .from("publication_subscriptions")
    .select(
      `*, publications(${PUBLIC_PUBLICATION_COLUMNS}, publication_newsletter_settings(enabled), documents_in_publications(documents(sort_date)))`,
    )
    .order(`created_at`, { ascending: false })
    .order(`uri`, { ascending: false })
    .order("documents(sort_date)", {
      ascending: false,
      referencedTable: "publications.documents_in_publications",
    })
    .limit(1, { referencedTable: "publications.documents_in_publications" })
    .limit(25)
    .eq("identity", identity);

  if (cursor) {
    query = query.or(
      `created_at.lt.${cursor.timestamp},and(created_at.eq.${cursor.timestamp},uri.lt.${cursor.uri})`,
    );
  }
  let { data: pubs, error } = await query;

  // The viewer manages their own subscriptions from this list, so those keep
  // the uri they're stored under. Anyone else's list is an offer to subscribe.
  const listed = (pubs ?? []).map((pub) => pub.publications);
  const prefer =
    identity === viewerDid
      ? null
      : await standardPublicationLookup(listed, fetchListingRows);

  const hydratedSubscriptions = (
    await Promise.all(
      listed.map((pub) =>
        hydratePublication(pub && prefer ? prefer(pub) : pub),
      ),
    )
  ).filter((sub): sub is PublicationSubscription => sub !== null);
  const nextCursor =
    pubs && pubs.length > 0
      ? {
          timestamp: pubs[pubs.length - 1].created_at,
          uri: pubs[pubs.length - 1].uri,
        }
      : null;

  return {
    subscriptions: hydratedSubscriptions,
    nextCursor,
  };
}

// Subscriptions that exist only as confirmed email-subscriber rows — no
// atproto record to show up in getSubscriptions. Always scoped to the signed-in
// viewer (never keyed by a caller-supplied did): email subscriptions are
// private, so they must never surface on public profile subscription lists.
export async function getEmailOnlySubscriptions(): Promise<
  PublicationSubscription[]
> {
  const identity = await getAuthIdentity();
  if (!identity) return [];

  const [{ data: emailRows }, { data: atprotoRows }] = await Promise.all([
    supabaseServerClient
      .from("publication_email_subscribers")
      .select("publication")
      .eq("identity_id", identity.id)
      .eq("state", "confirmed"),
    identity.atp_did
      ? supabaseServerClient
          .from("publication_subscriptions")
          .select("publication")
          .eq("identity", identity.atp_did)
      : { data: [] },
  ]);

  // Anything the viewer also holds an atproto subscription for already renders
  // in the main list; the same pub can also appear on multiple subscriber rows
  // (merged identities with several historical emails), which the Set folds.
  const atprotoPubs = new Set((atprotoRows ?? []).map((s) => s.publication));
  return getPublicationsByUris(
    [...new Set((emailRows ?? []).map((r) => r.publication))].filter(
      (uri) => !atprotoPubs.has(uri),
    ),
  );
}

// Full listing data for specific publications, in the same shape as
// getSubscriptions — used to pin paid memberships regardless of where they
// fall in the paginated subscription list.
export async function getPublicationsByUris(
  uris: string[],
): Promise<PublicationSubscription[]> {
  if (uris.length === 0) return [];
  let { data: pubs } = await fetchListingRows(uris);

  return (await Promise.all((pubs ?? []).map(hydratePublication))).filter(
    (pub): pub is PublicationSubscription => pub !== null,
  );
}

// Listing data for a publication's recommendations, in their order. The records
// can still name a legacy publication that has since migrated.
export async function getRecommendedPublications(
  uris: string[],
): Promise<PublicationSubscription[]> {
  const wanted = [
    ...new Set(uris.flatMap((uri) => [uri, standardPublicationUri(uri)])),
  ];
  const byUri = new Map(
    (await getPublicationsByUris(wanted)).map((pub) => [pub.uri, pub]),
  );
  const listings = uris.flatMap(
    (uri) => byUri.get(standardPublicationUri(uri)) ?? byUri.get(uri) ?? [],
  );
  return [...new Set(listings)];
}

function fetchListingRows(uris: string[]) {
  return supabaseServerClient
    .from("publications")
    .select(
      `${PUBLIC_PUBLICATION_COLUMNS}, publication_newsletter_settings(enabled), documents_in_publications(documents(sort_date))`,
    )
    .in("uri", uris)
    .order("documents(sort_date)", {
      ascending: false,
      referencedTable: "documents_in_publications",
    })
    .limit(1, { referencedTable: "documents_in_publications" });
}

async function hydratePublication<
  T extends { record: Json | null; identity_did: string | null },
>(pub: T | null): Promise<PublicationSubscription | null> {
  if (!pub) return null;
  const normalizedRecord = normalizePublicationRecord(pub.record);
  if (!normalizedRecord) return null;
  let id = await idResolver.did.resolve(pub.identity_did!);
  return {
    ...pub,
    record: normalizedRecord,
    authorProfile: id?.alsoKnownAs?.[0]
      ? { handle: `@${id.alsoKnownAs[0].slice(5)}` }
      : undefined,
  } as unknown as PublicationSubscription;
}

export type PublicationSubscription = {
  authorProfile?: { handle: string };
  record: NormalizedPublication;
  publication_newsletter_settings: { enabled: boolean } | null;
  uri: string;
  documents_in_publications: {
    documents: { sort_date: string } | null;
  }[];
};
