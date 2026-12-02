import { AtUri } from "@atproto/syntax";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { pool } from "supabase/pool";
import { supabaseServerClient } from "supabase/serverClient";
import { restoreOAuthSession } from "src/atproto-oauth";
import { AtpBaseClient } from "lexicons/api";
import { LIVE_MEMBERSHIP_STATUSES } from "src/membership";
import { oauth_store_key_prefix } from "app/api/oauth/[route]/oauth-metadata";

// NOT a server action — callers must check the requester is an admin.

// drizzle's sql template spreads a JS array into a parameter list, so arrays
// go over as one newline-joined text param.
const textArray = (values: string[]) =>
  sql`string_to_array(${values.join("\n")}, E'\n')`;

// LIKE pattern for every record uri in the account's repo, with the DID's own
// characters escaped so they can't act as wildcards.
const repoUriPattern = (did: string) =>
  `at://${did.replace(/[\\%_]/g, "\\$&")}/%`;

export type AccountDeletionPlan = {
  identityId: string;
  did: string | null;
  email: string | null;
  // Publications the account owns. `leaflet` marks the ones made in Leaflet:
  // only their site.standard records are removed from the PDS.
  publications: { uri: string; name: string; leaflet: boolean }[];
  documentCount: number;
  // Leaflets deleted outright, and ones left alone because they're shared
  // with another account.
  leafletsToDelete: number;
  leafletsShared: number;
  // Reasons the deletion can't go ahead yet.
  blockers: string[];
  warnings: string[];
};

type Leaflet = { token: string; root_entity: string; entity_set: string };

type PlanRows = {
  plan: AccountDeletionPlan;
  leaflets: Leaflet[];
  leafletPublications: string[];
  leafletDocuments: string[];
};

export async function planAccountDeletion(
  identityId: string,
): Promise<PlanRows> {
  const client = await pool.connect();
  try {
    const db = drizzle(client);
    let { rows: idRows } = await db.execute<{
      id: string;
      atp_did: string | null;
      email: string | null;
    }>(sql`select id, atp_did, email from identities where id = ${identityId}`);
    let identity = idRows[0];
    if (!identity) throw new Error("Account not found");
    let did = identity.atp_did;
    let uriPrefix = did ? repoUriPattern(did) : null;

    let { rows: pubs } = await db.execute<{
      uri: string;
      name: string;
      leaflet: boolean;
    }>(sql`
      select p.uri, p.name,
        (p.draft_leaflet is not null
          or exists (select 1 from leaflets_in_publications l where l.publication = p.uri)
        ) as leaflet
      from publications p
      where p.identity_did = ${did}
      order by p.name
    `);
    let leafletPublications = pubs.filter((p) => p.leaflet).map((p) => p.uri);

    let leafletDocuments: string[] = [];
    let documentCount = 0;
    if (uriPrefix) {
      let { rows: docs } = await db.execute<{ document: string }>(sql`
        select document from documents_in_publications
          where publication = any(${textArray(leafletPublications)})
            and document like ${uriPrefix}
        union select document from leaflets_to_documents where document like ${uriPrefix}
        union select doc from leaflets_in_publications where doc like ${uriPrefix}
      `);
      leafletDocuments = docs.map((d) => d.document);
      let { rows: count } = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from documents where identity_did = ${did}`,
      );
      documentCount = count[0]?.n ?? 0;
    }

    // Only leaflets the account can write to. One is shared — left in place,
    // with just this account's link to it removed — when any token onto it is
    // on another account's home page, another account is a contributor, or
    // it's a draft in someone else's publication.
    let { rows: leaflets } = await db.execute<
      Leaflet & { shared: boolean }
    >(sql`
      with owned as (
        select home_page as token from identities where id = ${identityId}
        union select token from permission_token_on_homepage where identity = ${identityId}
        union select draft_leaflet from publications
          where identity_did = ${did} and draft_leaflet is not null
        union select l.leaflet from leaflets_in_publications l
          join publications p on p.uri = l.publication
          where p.identity_did = ${did}
        union select leaflet from leaflets_to_documents
          where ${uriPrefix}::text is not null and document like ${uriPrefix}
      )
      select distinct on (o.token) o.token, t.root_entity, r.entity_set,
        exists (
          select 1 from permission_token_rights other
          left join permission_token_on_homepage h on h.token = other.token
          left join identities i on i.home_page = other.token
          where other.entity_set = r.entity_set
            and ((h.identity is not null and h.identity <> ${identityId})
              or (i.id is not null and i.id <> ${identityId}))
        ) or exists (
          select 1 from leaflet_contributors c
          where c.leaflet = o.token and c.contributor_did is distinct from ${did}
        ) or exists (
          select 1 from leaflets_in_publications l
          join publications p on p.uri = l.publication
          where l.leaflet = o.token and p.identity_did is distinct from ${did}
        ) as shared
      from owned o
      join permission_tokens t on t.id = o.token
      join permission_token_rights r on r.token = o.token and r.write
    `);

    let blockers: string[] = [];
    let warnings: string[] = [];
    let { rows: memberships } = await db.execute<{
      paying: number;
      paid: number;
    }>(sql`
      select
        count(*) filter (where identity_id = ${identityId})::int as paying,
        count(*) filter (where publication = any(${textArray(pubs.map((p) => p.uri))}))::int as paid
      from publication_memberships
      where status = any(${textArray(LIVE_MEMBERSHIP_STATUSES)})
        and (identity_id = ${identityId}
          or publication = any(${textArray(pubs.map((p) => p.uri))}))
    `);
    let m = memberships[0];
    if (m?.paying)
      blockers.push(
        `They have ${m.paying} live paid membership${m.paying === 1 ? "" : "s"}. Cancel ${m.paying === 1 ? "it" : "them"} in Stripe first, or they'll keep being charged.`,
      );
    if (m?.paid)
      blockers.push(
        `Their publications have ${m.paid} live paid member${m.paid === 1 ? "" : "s"}. Cancel those subscriptions in Stripe first.`,
      );
    let { rows: stripe } = await db.execute<{ stripe_account_id: string }>(
      sql`select stripe_account_id from stripe_connected_accounts where identity_id = ${identityId}`,
    );
    if (stripe[0])
      warnings.push(
        `Their Stripe connected account (${stripe[0].stripe_account_id}) is only unlinked here; it stays open in Stripe.`,
      );

    return {
      plan: {
        identityId,
        did,
        email: identity.email,
        publications: pubs,
        documentCount,
        leafletsToDelete: leaflets.filter((l) => !l.shared).length,
        leafletsShared: leaflets.filter((l) => l.shared).length,
        blockers,
        warnings,
      },
      leaflets: leaflets
        .filter((l) => !l.shared)
        .map(({ token, root_entity, entity_set }) => ({
          token,
          root_entity,
          entity_set,
        })),
      leafletPublications,
      leafletDocuments,
    };
  } finally {
    client.release();
  }
}

export type PdsDeletionResult = {
  deleted: Record<string, number>;
  failed: { uri: string; error: string }[];
};

const APPLY_WRITES_LIMIT = 200;

// Which of these publication and document uris belong to publications made in
// Leaflet (or are standalone posts published from Leaflet).
async function leafletManaged(
  publicationUris: string[],
  documentUris: string[],
): Promise<{ publications: Set<string>; documents: Set<string> }> {
  const client = await pool.connect();
  try {
    const db = drizzle(client);
    let { rows: pubs } = await db.execute<{ uri: string }>(sql`
      select p.uri from publications p
      where p.uri = any(${textArray(publicationUris)})
        and (p.draft_leaflet is not null
          or exists (select 1 from leaflets_in_publications l where l.publication = p.uri))
    `);
    let { rows: docs } = await db.execute<{ document: string }>(sql`
      select d.document from documents_in_publications d
      join publications p on p.uri = d.publication
      where d.document = any(${textArray(documentUris)})
        and (p.draft_leaflet is not null
          or exists (select 1 from leaflets_in_publications l where l.publication = p.uri))
      union select document from leaflets_to_documents
        where document = any(${textArray(documentUris)})
    `);
    return {
      publications: new Set(pubs.map((r) => r.uri)),
      documents: new Set(docs.map((r) => r.document)),
    };
  } finally {
    client.release();
  }
}

const STANDARD_COLLECTIONS = new Set([
  "site.standard.publication",
  "site.standard.document",
  "site.standard.graph.subscription",
  "site.standard.graph.recommend",
]);

type RepoRecord = { collection: string; uri: string; value: unknown };

const field = (value: unknown, key: string) => {
  let v = (value as Record<string, unknown> | null)?.[key];
  return typeof v === "string" ? v : undefined;
};

// Deletes every pub.leaflet.* record in the repo. Of the site.standard
// records, only those tied to Leaflet are deleted — checked against our
// database, since the account may also have publications from other apps:
// its publication and document records for publications made in Leaflet, and
// its subscriptions and recommends of Leaflet publications and posts. Any
// other site.standard collection is left alone.
export async function deletePdsRecords(
  identityId: string,
): Promise<PdsDeletionResult> {
  let { plan, leafletPublications, leafletDocuments } =
    await planAccountDeletion(identityId);
  if (!plan.did) throw new Error("This account has no atproto repo");
  if (plan.blockers.length) throw new Error(plan.blockers.join(" "));
  let did = plan.did;

  let session = await restoreOAuthSession(did);
  if (!session.ok)
    throw new Error(
      `Can't act on their PDS: ${session.error.message}. Send them a deletion link, or delete from the database only.`,
    );
  let agent = new AtpBaseClient(session.value.fetchHandler.bind(session.value));

  let { data: repo } = await agent.com.atproto.repo.describeRepo({ repo: did });
  let records: RepoRecord[] = [];
  for (let collection of repo.collections) {
    if (
      !collection.startsWith("pub.leaflet.") &&
      !STANDARD_COLLECTIONS.has(collection)
    )
      continue;
    let cursor: string | undefined;
    do {
      let { data } = await agent.com.atproto.repo.listRecords({
        repo: did,
        collection,
        limit: 100,
        cursor,
      });
      for (let r of data.records)
        records.push({ collection, uri: r.uri, value: r.value });
      cursor = data.records.length ? data.cursor : undefined;
    } while (cursor);
  }

  let referenced = await leafletManaged(
    records
      .filter((r) => r.collection === "site.standard.graph.subscription")
      .map((r) => field(r.value, "publication"))
      .filter((u): u is string => !!u),
    records
      .filter((r) => r.collection === "site.standard.graph.recommend")
      .map((r) => field(r.value, "document"))
      .filter((u): u is string => !!u),
  );
  let ownPubs = new Set(leafletPublications);
  let ownDocs = new Set(leafletDocuments);
  let isLeafletRecord = (r: RepoRecord) => {
    switch (r.collection) {
      case "site.standard.publication":
        return ownPubs.has(r.uri);
      case "site.standard.document": {
        let site = field(r.value, "site");
        return ownDocs.has(r.uri) || (!!site && ownPubs.has(site));
      }
      case "site.standard.graph.subscription": {
        let pub = field(r.value, "publication");
        return !!pub && referenced.publications.has(pub);
      }
      case "site.standard.graph.recommend": {
        let doc = field(r.value, "document");
        return !!doc && referenced.documents.has(doc);
      }
      default:
        return r.collection.startsWith("pub.leaflet.");
    }
  };
  let targets = records
    .filter(isLeafletRecord)
    .map((r) => ({ ...r, rkey: new AtUri(r.uri).rkey }));

  let result: PdsDeletionResult = { deleted: {}, failed: [] };
  let count = (collection: string) =>
    (result.deleted[collection] = (result.deleted[collection] ?? 0) + 1);
  for (let i = 0; i < targets.length; i += APPLY_WRITES_LIMIT) {
    let batch = targets.slice(i, i + APPLY_WRITES_LIMIT);
    try {
      await agent.com.atproto.repo.applyWrites({
        repo: did,
        writes: batch.map((t) => ({
          $type: "com.atproto.repo.applyWrites#delete",
          collection: t.collection,
          rkey: t.rkey,
        })),
      });
      for (let t of batch) count(t.collection);
    } catch {
      // One record outside the session's scope fails the whole batch; retry
      // one at a time so the rest still go and the failures are named.
      for (let t of batch) {
        try {
          await agent.com.atproto.repo.deleteRecord({
            repo: did,
            collection: t.collection,
            rkey: t.rkey,
          });
          count(t.collection);
        } catch (e) {
          result.failed.push({
            uri: t.uri,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    }
  }
  return result;
}

// Tables keyed by a record uri in the account's repo that don't cascade from
// identities or documents.
const REPO_URI_TABLES = [
  "comments_on_documents",
  "comment_tombstones",
  "hidden_comments",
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

export async function deleteAccountData(
  identityId: string,
): Promise<{ storageErrors: string[] }> {
  let { plan, leaflets } = await planAccountDeletion(identityId);
  if (plan.blockers.length) throw new Error(plan.blockers.join(" "));
  let { did, email } = plan;

  let emailRenderKeys: string[] = [];
  const client = await pool.connect();
  try {
    const db = drizzle(client);
    await db.transaction(async (tx) => {
      if (did) {
        let { rows: renders } = await tx.execute<{ key: string }>(sql`
          delete from email_render_images
          where spec->>'themeDid' = ${did}
          returning key
        `);
        emailRenderKeys = renders.map((r) => r.key);
        let uriPrefix = repoUriPattern(did);
        for (let table of REPO_URI_TABLES)
          await tx.execute(
            sql`delete from ${sql.identifier(table)} where uri like ${uriPrefix}`,
          );
        await tx.execute(
          sql`delete from documents where identity_did = ${did}`,
        );
        await tx.execute(
          sql`delete from document_links where author_did = ${did}`,
        );
        await tx.execute(
          sql`delete from oauth_session_store where key = ${oauth_store_key_prefix + did}`,
        );
        // Publications go before the leaflets: publications.draft_leaflet
        // doesn't cascade.
        await tx.execute(
          sql`delete from publications where identity_did = ${did}`,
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

      for (let leaflet of leaflets) {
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
  // Storage isn't transactional, so it's removed once the rows are gone.
  // Leaflet images go through blob_cleanup_queue instead, which keeps any
  // that another leaflet still uses.
  return {
    storageErrors: did ? await removeAccountStorage(did, emailRenderKeys) : [],
  };
}

const ASSET_BUCKET = "minilink-user-assets";

// Objects keyed to the account rather than to a leaflet: members-only images
// copied out for its published posts (see makeGatedImageStore), and email
// renders themed with its publications.
async function removeAccountStorage(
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

export type DeletionRequest = {
  createdAt: string;
  expiresAt: string;
  completedAt: string | null;
  result: PdsDeletionResult | null;
};

const REQUEST_LIFETIME = "7 days";

export async function getDeletionRequest(
  identityId: string,
): Promise<DeletionRequest | null> {
  const client = await pool.connect();
  try {
    let { rows } = await drizzle(client).execute<{
      created_at: string;
      expires_at: string;
      completed_at: string | null;
      result: PdsDeletionResult | null;
    }>(sql`
      select created_at, expires_at, completed_at, result
      from account_deletion_requests where identity_id = ${identityId}
    `);
    let r = rows[0];
    return r
      ? {
          createdAt: r.created_at,
          expiresAt: r.expires_at,
          completedAt: r.completed_at,
          result: r.result,
        }
      : null;
  } finally {
    client.release();
  }
}

// Lets the account delete its own PDS records at /delete-records for the next
// week. Re-requesting restarts the clock.
export async function createDeletionRequest(identityId: string) {
  const client = await pool.connect();
  try {
    await drizzle(client).execute(sql`
      insert into account_deletion_requests (identity_id, expires_at)
      values (${identityId}, now() + ${REQUEST_LIFETIME}::interval)
      on conflict (identity_id) do update set
        created_at = now(),
        expires_at = excluded.expires_at,
        completed_at = null,
        result = null
    `);
  } finally {
    client.release();
  }
}

// Run by the account itself, with the session it just logged in with.
export async function runRequestedPdsDeletion(
  identityId: string,
): Promise<PdsDeletionResult> {
  let request = await getDeletionRequest(identityId);
  if (!request || new Date(request.expiresAt) < new Date())
    throw new Error("There's no open deletion request for this account.");
  let result = await deletePdsRecords(identityId);
  const client = await pool.connect();
  try {
    // Left open when some records failed, so they can try again.
    await drizzle(client).execute(sql`
      update account_deletion_requests set
        result = ${JSON.stringify(result)}::jsonb,
        completed_at = ${result.failed.length === 0 ? sql`now()` : sql`null`}
      where identity_id = ${identityId}
    `);
  } finally {
    client.release();
  }
  return result;
}
