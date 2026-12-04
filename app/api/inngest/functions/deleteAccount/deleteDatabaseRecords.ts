import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getCache } from "@vercel/functions";
import { pool } from "supabase/pool";
import { supabaseServerClient } from "supabase/serverClient";
import type { Json } from "supabase/database.types";
import { tombstoneRecord } from "src/comments/tombstoneComment";
import { oauth_store_key_prefix } from "app/api/oauth/[route]/oauth-metadata";
import { repoUriPattern, textArray } from "./sqlHelpers";
import type { AccountDeletionSnapshot } from "./accountDeletionTypes";

// Tables keyed by a record uri in the account's repo that don't cascade from
// identities or documents. Comments aren't here: they're tombstoned.
const REPO_URI_TABLES = [
  "atp_poll_votes",
  "atp_poll_records",
  "bsky_posts",
  "document_questions",
  "document_question_answers",
  "document_question_visibility",
  "document_replies",
  "document_reply_visibility",
  "document_comment_author_moderation",
  "publication_recommendations",
  "mention_services",
  "mention_service_configs",
] as const;

// One transaction, so a failure leaves the account as it was.
// `releasedDomains` are the default subdomains to drop; one still on the
// Vercel project keeps its row so it can be found and removed by hand.
export async function deleteAccountRows(
  snapshot: AccountDeletionSnapshot,
  releasedDomains: string[],
): Promise<{ emailRenderKeys: string[] }> {
  let { identityId, did, email } = snapshot.plan;
  let released = new Set(releasedDomains);
  let emailRenderKeys: string[] = [];
  const client = await pool.connect();
  try {
    const db = drizzle(client);
    await db.transaction(async (tx) => {
      // custom_domain_routes.domain doesn't cascade, and the account's own
      // domains go with the identity.
      await tx.execute(sql`
        delete from custom_domain_routes
        where domain = any(${textArray(snapshot.domains.map((d) => d.domain))})
      `);
      await tx.execute(sql`
        delete from custom_domains
        where domain = any(${textArray(
          snapshot.domains
            .filter((d) => !d.userAdded && released.has(d.domain))
            .map((d) => d.domain),
        )})
      `);

      if (did) {
        let uriPrefix = repoUriPattern(did);
        // Replies to their comments thread under a tombstone's placeholder,
        // so their comments are tombstoned rather than dropped.
        let { rows: comments } = await tx.execute<{
          uri: string;
          document: string | null;
          record: Json;
        }>(sql`
          select uri, document, record from comments_on_documents where uri like ${uriPrefix}
          union all
          select uri, document, record from hidden_comments where uri like ${uriPrefix}
        `);
        if (comments.length)
          await tx.execute(sql`
            insert into comment_tombstones (uri, document, record)
            select uri, document, record
            from jsonb_to_recordset(${JSON.stringify(
              comments.map((c) => ({
                uri: c.uri,
                document: c.document,
                record: tombstoneRecord(c.record),
              })),
            )}::jsonb) as t(uri text, document text, record jsonb)
            on conflict (uri) do nothing
          `);
        await tx.execute(
          sql`delete from comments_on_documents where uri like ${uriPrefix}`,
        );
        await tx.execute(
          sql`delete from hidden_comments where uri like ${uriPrefix}`,
        );

        let { rows: renders } = await tx.execute<{ key: string }>(sql`
          delete from email_render_images
          where spec->>'themeDid' = ${did}
          returning key
        `);
        emailRenderKeys = renders.map((r) => r.key);
        for (let table of REPO_URI_TABLES)
          await tx.execute(
            sql`delete from ${sql.identifier(table)} where uri like ${uriPrefix}`,
          );
        await tx.execute(
          sql`delete from oauth_session_store where key = ${oauth_store_key_prefix + did}`,
        );
        // Before documents (publication_pages.document doesn't cascade) and
        // before the leaflets (nor does publications.draft_leaflet).
        await tx.execute(
          sql`delete from publications where identity_did = ${did}`,
        );
        await tx.execute(
          sql`delete from documents where identity_did = ${did}`,
        );
        await tx.execute(
          sql`delete from document_links where author_did = ${did}`,
        );
      }

      // Before the leaflets: deleting their home page cascades to the
      // identity, which would null these rows' identity_id.
      await tx.execute(
        sql`delete from publication_email_subscribers where identity_id = ${identityId}`,
      );
      if (email)
        await tx.execute(
          sql`delete from publication_email_subscribers where lower(email) = lower(${email})`,
        );

      for (let leaflet of snapshot.leaflets) {
        await tx.execute(sql`
          insert into blob_cleanup_queue (path)
          select distinct split_part(split_part(data->>'src', '?', 1), '/', -1)
          from get_facts(${leaflet.root_entity})
          where data->>'type' = 'image' and data ? 'src'
          on conflict do nothing
        `);
        // Each leaflet has its own entity set; removing it takes the leaflet's
        // tokens with it through permission_tokens.root_entity.
        await tx.execute(
          sql`delete from entities where set = ${leaflet.entity_set}`,
        );
      }

      await tx.execute(sql`delete from identities where id = ${identityId}`);
    });
  } finally {
    client.release();
  }
  return { emailRenderKeys };
}

const ASSET_BUCKET = "minilink-user-assets";

// Objects keyed to the account rather than to a leaflet: members-only images
// copied out for its published posts (see makeGatedImageStore), and email
// renders themed with its publications. Leaflet images go through
// blob_cleanup_queue instead, which keeps any that another leaflet still uses.
export async function removeAccountStorage(
  did: string,
  emailRenderKeys: string[],
): Promise<string[]> {
  let storage = supabaseServerClient.storage.from(ASSET_BUCKET);
  let errors: string[] = [];
  let paths = emailRenderKeys.map((key) => `email-renders/${key}.png`);

  let gatedRoot = `gated-documents/${did.replaceAll(":", ".")}`;
  let { data: docFolders, error } = await storage.list(gatedRoot, {
    limit: 1000,
  });
  if (error) errors.push(`Listing ${gatedRoot}: ${error.message}`);
  for (let folder of docFolders ?? []) {
    let { data: files, error } = await storage.list(
      `${gatedRoot}/${folder.name}`,
      { limit: 1000 },
    );
    if (error)
      errors.push(`Listing ${gatedRoot}/${folder.name}: ${error.message}`);
    for (let f of files ?? [])
      paths.push(`${gatedRoot}/${folder.name}/${f.name}`);
  }

  for (let i = 0; i < paths.length; i += 1000) {
    let { error } = await storage.remove(paths.slice(i, i + 1000));
    if (error) errors.push(`Removing files: ${error.message}`);
  }
  return errors;
}

export async function expireAccountCaches(
  snapshot: Pick<AccountDeletionSnapshot, "paths" | "domains">,
) {
  for (let path of snapshot.paths) revalidatePath(path);
  await Promise.all(
    snapshot.domains.map(async (d) => {
      try {
        await getCache().expireTag(`domain:${d.domain}`);
      } catch {}
    }),
  );
}
