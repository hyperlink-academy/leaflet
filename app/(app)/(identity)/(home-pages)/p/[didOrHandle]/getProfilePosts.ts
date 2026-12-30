"use server";

import { supabaseServerClient } from "supabase/serverClient";
import { getPublicationURL } from "src/utils/getPublicationURL";
import type { Post } from "actions/reader/getReaderFeed";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { normalizeDocumentPreview } from "src/membership";
import { deduplicateByUriOrdered } from "src/utils/deduplicateRecords";
import { standardPublicationLookup } from "src/utils/preferStandardPublications";
import { resolveBylineProfiles } from "src/utils/resolveBylineProfiles";
import { idResolver } from "src/identity";
import { blockedAmong } from "src/review/blocked";
import { AtUri } from "@atproto/api";

export type Cursor = {
  sort_date: string;
  uri: string;
};

export async function getProfilePosts(
  did: string,
  cursor?: Cursor | null,
): Promise<{ posts: Post[]; nextCursor: Cursor | null }> {
  const limit = 20;
  if ((await blockedAmong([did])).has(did))
    return { posts: [], nextCursor: null };

  let [{ data: rawFeed, error }, resolved] = await Promise.all([
    supabaseServerClient.rpc("get_profile_posts", {
      p_did: did,
      p_cursor_sort_date: cursor?.sort_date ?? undefined,
      p_cursor_uri: cursor?.uri ?? undefined,
      p_limit: limit,
    }),
    idResolver.did.resolve(did).catch(() => null),
  ]);

  if (error) {
    console.error("[getProfilePosts] rpc error:", error);
    return { posts: [], nextCursor: null };
  }

  let feed = deduplicateByUriOrdered(rawFeed || []);
  if (feed.length === 0) return { posts: [], nextCursor: null };

  let resolvedHandle = resolved?.alsoKnownAs?.[0]?.slice(5);
  let handle = resolvedHandle ? `@${resolvedHandle}` : null;
  let posts: Post[] = [];

  const publicationOf = (row: (typeof feed)[number]) =>
    row.publication_uri
      ? { uri: row.publication_uri, record: row.publication_record }
      : null;
  const prefer = await standardPublicationLookup(
    feed.map(publicationOf),
    (uris) =>
      supabaseServerClient
        .from("publications")
        .select("uri, record")
        .in("uri", uris),
  );

  for (let row of feed) {
    const normalizedData = normalizeDocumentPreview(row.data, row.uri);
    if (!normalizedData) continue;

    const filedPublication = publicationOf(row);
    const publication = filedPublication && prefer(filedPublication);

    let post: Post = {
      ownerDid: handle,
      contributors: await resolveBylineProfiles(
        normalizedData,
        new AtUri(row.uri).host,
      ),
      documents: {
        data: normalizedData,
        uri: row.uri,
        sort_date: row.sort_date,
        comments_on_documents: [{ count: Number(row.comments_count) }],
        document_mentions_in_bsky: [{ count: Number(row.mentions_count) }],
        recommends_on_documents: [{ count: Number(row.recommends_count) }],
      },
    };

    if (publication) {
      post.publication = {
        href: getPublicationURL(publication),
        pubRecord: publication.record
          ? normalizePublicationRecord(publication.record)
          : null,
        uri: publication.uri,
      };
    }

    posts.push(post);
  }

  const nextCursor =
    posts.length === limit
      ? {
          sort_date: posts[posts.length - 1].documents.sort_date,
          uri: posts[posts.length - 1].documents.uri,
        }
      : null;

  return { posts, nextCursor };
}
