import { AtUri } from "@atproto/syntax";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getCache } from "@vercel/functions";
import { pool } from "supabase/pool";
import { supabaseServerClient } from "supabase/serverClient";
import type { Json } from "supabase/database.types";
import { restoreOAuthSession } from "src/atproto-oauth";
import { AtpBaseClient } from "lexicons/api";
import { LIVE_MEMBERSHIP_STATUSES } from "src/membership";
import { isAdminIdentity } from "src/adminAllowlist";
import { tombstoneRecord } from "src/comments/tombstoneComment";
import { allPublicationPaths } from "src/utils/revalidatePublication";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { isProductionDomain } from "src/utils/isProductionDeployment";
import { vercel, VERCEL_PROJECT, VERCEL_TEAM } from "src/vercel";
import { getStripe } from "stripe/client";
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

type AccountDomain = {
  domain: string;
  // Added by the user (with a www. redirect beside it), as opposed to a
  // publication's default leaflet.pub subdomain.
  userAdded: boolean;
};

// Everything the deletion acts on, worked out before anything is deleted. The
// appview drops publication and document rows as their PDS records go, and
// those rows are the only link to a publication's drafts, its default
// subdomain and its cached pages.
export type AccountDeletionSnapshot = {
  plan: AccountDeletionPlan;
  leaflets: Leaflet[];
  leafletPublications: string[];
  leafletDocuments: string[];
  domains: AccountDomain[];
  paths: string[];
  proSubscriptionId: string | null;
};

export async function planAccountDeletion(
  identityId: string,
): Promise<AccountDeletionSnapshot | null> {
  const client = await pool.connect();
  try {
    const db = drizzle(client);
    let { rows: idRows } = await db.execute<{
      id: string;
      atp_did: string | null;
      email: string | null;
    }>(sql`select id, atp_did, email from identities where id = ${identityId}`);
    let identity = idRows[0];
    if (!identity) return null;
    // The id as stored, so the admin check can't be dodged with another
    // spelling of the same uuid.
    let id = identity.id;
    let did = identity.atp_did;
    let email = identity.email;
    let uriPrefix = did ? repoUriPattern(did) : null;

    let { rows: pubs } = await db.execute<{
      uri: string;
      name: string;
      record: Json;
      leaflet: boolean;
    }>(sql`
      select p.uri, p.name, p.record,
        (p.draft_leaflet is not null
          or exists (select 1 from leaflets_in_publications l where l.publication = p.uri)
        ) as leaflet
      from publications p
      where p.identity_did = ${did}
      order by p.name
    `);
    let leafletPublications = pubs.filter((p) => p.leaflet).map((p) => p.uri);

    let leafletDocuments: string[] = [];
    let documents: string[] = [];
    if (uriPrefix) {
      let { rows: docs } = await db.execute<{ document: string }>(sql`
        select document from documents_in_publications
          where publication = any(${textArray(leafletPublications)})
            and document like ${uriPrefix}
        union select document from leaflets_to_documents where document like ${uriPrefix}
        union select doc from leaflets_in_publications where doc like ${uriPrefix}
      `);
      leafletDocuments = docs.map((d) => d.document);
      let { rows: all } = await db.execute<{ uri: string }>(
        sql`select uri from documents where identity_did = ${did}`,
      );
      documents = all.map((d) => d.uri);
    }

    // Only leaflets the account can write to. One is shared — left in place,
    // with just this account's links to it removed — when anything belonging
    // to another account points at a token on it: their home page, their
    // contributor role, their publication (as a draft, a page's source or a
    // post), their published post, or a route on their custom domain.
    let { rows: leaflets } = await db.execute<
      Leaflet & { shared: boolean }
    >(sql`
      with owned as (
        select home_page as token from identities where id = ${id}
        union select token from permission_token_on_homepage where identity = ${id}
        union select draft_leaflet from publications
          where identity_did = ${did} and draft_leaflet is not null
        union select l.leaflet from leaflets_in_publications l
          join publications p on p.uri = l.publication
          where p.identity_did = ${did}
        union select pp.leaflet_src from publication_pages pp
          join publications p on p.uri = pp.publication
          where p.identity_did = ${did} and pp.leaflet_src is not null
        union select leaflet from leaflets_to_documents
          where ${uriPrefix}::text is not null and document like ${uriPrefix}
      ),
      sets as (
        select distinct on (r.entity_set) o.token, t.root_entity, r.entity_set
        from owned o
        join permission_tokens t on t.id = o.token
        join permission_token_rights r on r.token = o.token and r.write
        order by r.entity_set, o.token
      )
      select s.token, s.root_entity, s.entity_set,
        exists (
          select 1 from permission_token_rights st
          where st.entity_set = s.entity_set and (
            exists (select 1 from permission_token_on_homepage h
              where h.token = st.token and h.identity <> ${id})
            or exists (select 1 from identities i
              where i.home_page = st.token and i.id <> ${id})
            or exists (select 1 from leaflet_contributors c
              where c.leaflet = st.token and c.contributor_did is distinct from ${did})
            or exists (select 1 from leaflets_in_publications l
              join publications p on p.uri = l.publication
              where l.leaflet = st.token and p.identity_did is distinct from ${did})
            or exists (select 1 from publications p
              where p.draft_leaflet = st.token and p.identity_did is distinct from ${did})
            or exists (select 1 from publication_pages pp
              join publications p on p.uri = pp.publication
              where pp.leaflet_src = st.token and p.identity_did is distinct from ${did})
            or exists (select 1 from leaflets_to_documents ld
              where ld.leaflet = st.token
                and (${uriPrefix}::text is null or ld.document not like ${uriPrefix}))
            or exists (select 1 from custom_domain_routes cr
              join custom_domains cd on cd.domain = cr.domain
              where st.token in (cr.edit_permission_token, cr.view_permission_token)
                and not coalesce(cd.identity_id = ${id}::uuid or cd.identity = ${email}::text, false))
          )
        ) as shared
      from sets s
    `);

    // A publication's default subdomain is the only custom_domains row with
    // no owner; it's tied to the account only through publication_domains.
    let { rows: domains } = await db.execute<AccountDomain>(sql`
      select domain, true as "userAdded" from custom_domains
        where identity_id = ${id} or (${email}::text is not null and identity = ${email})
      union
      select d.domain, false from custom_domains d
        join publication_domains pd on pd.domain = d.domain
        join publications p on p.uri = pd.publication
        where p.identity_did = ${did} and d.identity_id is null
          and d.domain like '%.leaflet.pub'
    `);

    let blockers: string[] = [];
    let warnings: string[] = [];
    if (isAdminIdentity(id)) blockers.push("This is an admin account.");
    let pubUris = pubs.map((p) => p.uri);
    let { rows: memberships } = await db.execute<{
      paying: number;
      paid: number;
    }>(sql`
      select
        count(*) filter (where identity_id = ${id})::int as paying,
        count(*) filter (where publication = any(${textArray(pubUris)}))::int as paid
      from publication_memberships
      where status = any(${textArray(LIVE_MEMBERSHIP_STATUSES)})
        and (identity_id = ${id} or publication = any(${textArray(pubUris)}))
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
    let { rows: pro } = await db.execute<{
      status: string | null;
      stripe_subscription_id: string;
    }>(sql`
      select status, stripe_subscription_id from user_subscriptions
      where identity_id = ${id}
        and stripe_subscription_id is not null
        and status is distinct from 'canceled'
        and status is distinct from 'incomplete_expired'
    `);
    let proSubscriptionId = pro[0]?.stripe_subscription_id ?? null;
    if (pro[0])
      warnings.push(
        `Their Leaflet Pro subscription (${pro[0].status ?? "unknown status"}) will be cancelled in Stripe, effective immediately and without a refund.`,
      );
    let { rows: stripe } = await db.execute<{ stripe_account_id: string }>(
      sql`select stripe_account_id from stripe_connected_accounts where identity_id = ${id}`,
    );
    if (stripe[0])
      warnings.push(
        `Their Stripe connected account (${stripe[0].stripe_account_id}) is only unlinked here; it stays open in Stripe.`,
      );

    let paths = new Set<string>();
    for (let p of pubs)
      for (let path of await allPublicationPaths(p.uri, [
        p.name,
        normalizePublicationRecord(p.record)?.name,
      ]))
        paths.add(path);
    for (let uri of documents) {
      let u = new AtUri(uri);
      paths.add(`/p/${u.host}/${u.rkey}`);
    }

    return {
      plan: {
        identityId: id,
        did,
        email,
        publications: pubs.map(({ uri, name, leaflet }) => ({
          uri,
          name,
          leaflet,
        })),
        documentCount: documents.length,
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
      domains,
      paths: [...paths],
      proSubscriptionId,
    };
  } finally {
    client.release();
  }
}

export type PdsTarget = { collection: string; rkey: string; uri: string };

export type PdsDeletionResult = {
  deleted: Record<string, number>;
  failed: { uri: string; error: string }[];
};

async function agentFor(did: string) {
  let session = await restoreOAuthSession(did);
  if (!session.ok)
    throw new Error(`Can't act on their PDS: ${session.error.message}`);
  return new AtpBaseClient(session.value.fetchHandler.bind(session.value));
}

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

// Every pub.leaflet.* record in the repo. Of the site.standard records, only
// those tied to Leaflet — checked against our database, since the account may
// also have publications from other apps: its publication and document
// records for publications made in Leaflet, and its subscriptions and
// recommends of Leaflet publications and posts. Any other site.standard
// collection is left alone.
export async function listPdsTargets(
  snapshot: Pick<
    AccountDeletionSnapshot,
    "leafletPublications" | "leafletDocuments"
  > & { did: string },
): Promise<PdsTarget[]> {
  let { did } = snapshot;
  let agent = await agentFor(did);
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
  let ownPubs = new Set(snapshot.leafletPublications);
  let ownDocs = new Set(snapshot.leafletDocuments);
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
  return records.filter(isLeafletRecord).map((r) => ({
    collection: r.collection,
    rkey: new AtUri(r.uri).rkey,
    uri: r.uri,
  }));
}

export const APPLY_WRITES_LIMIT = 200;

// At most APPLY_WRITES_LIMIT targets. Safe to retry: applyWrites rejects a
// batch with a record that's already gone, and deleteRecord, which the batch
// falls back to, doesn't.
export async function deletePdsTargets(
  did: string,
  targets: PdsTarget[],
): Promise<PdsDeletionResult> {
  let agent = await agentFor(did);
  let result: PdsDeletionResult = { deleted: {}, failed: [] };
  let count = (collection: string) =>
    (result.deleted[collection] = (result.deleted[collection] ?? 0) + 1);
  try {
    await agent.com.atproto.repo.applyWrites({
      repo: did,
      writes: targets.map((t) => ({
        $type: "com.atproto.repo.applyWrites#delete",
        collection: t.collection,
        rkey: t.rkey,
      })),
    });
    for (let t of targets) count(t.collection);
  } catch {
    // One bad record fails the whole batch; go one at a time so the rest
    // still go and the failures are named.
    for (let t of targets) {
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
  return result;
}

export function mergePdsResults(
  a: PdsDeletionResult,
  b: PdsDeletionResult,
): PdsDeletionResult {
  let deleted = { ...a.deleted };
  for (let [collection, n] of Object.entries(b.deleted))
    deleted[collection] = (deleted[collection] ?? 0) + n;
  return { deleted, failed: [...a.failed, ...b.failed] };
}

// Its user_subscriptions row cascades away with the identity, so a
// subscription left running would keep billing an account that's gone.
export async function cancelProSubscription(subscriptionId: string) {
  let stripe = getStripe();
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (e) {
    // Cancelling one that has already ended throws, but that's the state we
    // want; fail only if it's still live or we can't tell.
    let sub = await stripe.subscriptions
      .retrieve(subscriptionId)
      .catch((err) =>
        (err as { code?: string })?.code === "resource_missing"
          ? null
          : undefined,
      );
    if (
      sub !== null &&
      sub?.status !== "canceled" &&
      sub?.status !== "incomplete_expired"
    )
      throw e;
  }
}

async function removeProjectDomain(domain: string) {
  try {
    await vercel.projects.removeProjectDomain({
      idOrName: VERCEL_PROJECT,
      teamId: VERCEL_TEAM,
      domain,
    });
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode !== 404) throw e;
  }
}

// Takes the account's domains off the Vercel project so they can be used
// elsewhere (and default subdomains claimed again). Outside production the
// project is left alone: a local account's domain may be a real one.
export async function releaseDomains(
  domains: AccountDomain[],
): Promise<{ released: string[]; failed: string[] }> {
  let released: string[] = [];
  let failed: string[] = [];
  for (let { domain, userAdded } of domains) {
    if (!isProductionDomain()) {
      released.push(domain);
      continue;
    }
    try {
      await removeProjectDomain(domain);
      if (userAdded) await removeProjectDomain(`www.${domain}`).catch(() => {});
      released.push(domain);
    } catch (e) {
      console.error("[delete-account] removing domain from Vercel", domain, e);
      failed.push(domain);
    }
  }
  return { released, failed };
}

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

export type AccountDeletionOutcome =
  | { status: "not-found" }
  | { status: "blocked"; blockers: string[] }
  // Nothing has been removed from the database; the publication records are
  // still on the PDS too.
  | { status: "pds-failed"; pds: PdsDeletionResult }
  | {
      status: "deleted";
      pds: PdsDeletionResult | null;
      // Still on the Vercel project; remove them there by hand.
      unreleasedDomains: string[];
      storageErrors: string[];
    };
