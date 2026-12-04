import { AtUri } from "@atproto/syntax";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { pool } from "supabase/pool";
import type { Json } from "supabase/database.types";
import { LIVE_MEMBERSHIP_STATUSES } from "src/membership";
import { isAdminIdentity } from "src/adminAllowlist";
import { allPublicationPaths } from "src/utils/revalidatePublication";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { repoUriPattern, textArray } from "./sqlHelpers";
import type {
  AccountDeletionSnapshot,
  AccountDomain,
  Leaflet,
} from "./accountDeletionTypes";

// NOT a server action — callers must check the requester is an admin.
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
