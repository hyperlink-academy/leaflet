"use server";
import { Database } from "supabase/database.types";
import { createServerClient } from "@supabase/ssr";
import { getCache } from "@vercel/functions";
import { getAuthIdentity } from "src/auth";
import { vercel, VERCEL_PROJECT, VERCEL_TEAM } from "src/vercel";

let supabase = createServerClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_API_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string,
  { cookies: {} },
);

// Shared helpers
// ==============

async function expireDomainCache(domain: string) {
  try {
    await getCache().expireTag(`domain:${domain}`);
  } catch {}
}

async function assertOwnsDomain(domain: string) {
  let identity = await getAuthIdentity();
  if (!identity) return null;
  let { data: owned } = await supabase
    .from("custom_domains")
    .select("domain")
    .eq("identity_id", identity.id)
    .eq("domain", domain)
    .maybeSingle();
  if (!owned) return null;
  return identity;
}

// Clear all assignments (routes + publication links) for a domain,
// without deleting the domain itself.
async function clearAllAssignments(domain: string) {
  await Promise.all([
    supabase.from("custom_domain_routes").delete().eq("domain", domain),
    supabase.from("publication_domains").delete().eq("domain", domain),
  ]);
}

// Adding domains
// ==============

type AddDomainError =
  | "unknown-error"
  | "invalid_domain"
  | "domain_already_in_use";

export async function addDomain(
  domain: string,
): Promise<{ error?: AddDomainError; domain?: string }> {
  // Middleware matches the request's Host header exactly, which is always lowercase.
  domain = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  let identity = await getAuthIdentity();
  if (!identity || (!identity.email && !identity.atp_did)) return {};
  if (
    domain.includes("leaflet.pub") &&
    (!identity.email ||
      ![
        "celine@hyperlink.academy",
        "brendan@hyperlink.academy",
        "jared@hyperlink.academy",
        "brendan.schlagel@gmail.com",
      ].includes(identity.email))
  )
    return {};

  let { data: existing } = await supabase
    .from("custom_domains")
    .select("domain")
    .eq("identity_id", identity.id)
    .eq("domain", domain)
    .maybeSingle();
  if (existing) return { domain };

  return await createDomain(domain, identity.email, identity.id);
}

async function createDomain(
  domain: string,
  email: string | null,
  identity_id: string,
) {
  try {
    await vercel.projects.addProjectDomain({
      idOrName: VERCEL_PROJECT,
      teamId: VERCEL_TEAM,
      requestBody: { name: domain },
    });
  } catch (e) {
    console.log(e);
    let error: AddDomainError = "unknown-error";
    if ((e as any).rawValue) {
      error =
        (e as { rawValue?: { error?: { code?: "invalid_domain" } } })?.rawValue
          ?.error?.code || "unknown-error";
    }
    if ((e as any).body) {
      try {
        error = JSON.parse((e as any).body)?.error?.code || "unknown-error";
      } catch (e) {}
    }
    return { error };
  }

  // Best effort: the domain works without it, and the verify screen only shows
  // www records when Vercel knows about the www host.
  try {
    await vercel.projects.addProjectDomain({
      idOrName: VERCEL_PROJECT,
      teamId: VERCEL_TEAM,
      requestBody: {
        name: `www.${domain}`,
        redirect: domain,
        redirectStatusCode: 308,
      },
    });
  } catch (e) {
    console.log(e);
  }

  await supabase.from("custom_domains").insert({
    domain,
    identity: email,
    confirmed: false,
    identity_id,
  });
  return { domain };
}

// Assigning domains
// =================

// Point a domain at a leaflet document. Clears any existing assignment first,
// since a domain can only point to one thing at a time.
export async function assignDomainToDocument({
  domain,
  route,
  view_permission_token,
  edit_permission_token,
}: {
  domain: string;
  route: string;
  view_permission_token: string;
  edit_permission_token: string;
}) {
  if (!(await assertOwnsDomain(domain))) return null;

  await Promise.all([
    supabase.from("publication_domains").delete().eq("domain", domain),
    supabase
      .from("custom_domain_routes")
      .delete()
      .eq("edit_permission_token", edit_permission_token),
  ]);

  await supabase.from("custom_domain_routes").insert({
    domain,
    route,
    view_permission_token,
    edit_permission_token,
  });
  await expireDomainCache(domain);

  return true;
}

// Point a domain at a publication. Clears any existing assignment first.
export async function assignDomainToPublication({
  domain,
  publication_uri,
}: {
  domain: string;
  publication_uri: string;
}) {
  let identity = await assertOwnsDomain(domain);
  if (!identity || !identity.atp_did) return null;

  let { data: publication } = await supabase
    .from("publications")
    .select("*")
    .eq("uri", publication_uri)
    .single();
  if (publication?.identity_did !== identity.atp_did) return null;

  await clearAllAssignments(domain);

  await supabase.from("publication_domains").insert({
    publication: publication_uri,
    identity: identity.atp_did,
    domain,
  });
  await expireDomainCache(domain);

  return true;
}

// Removing assignments
// ====================

// Remove all assignments from a domain (routes + publication links),
// but keep the domain itself registered.
export async function removeDomainAssignment({ domain }: { domain: string }) {
  if (!(await assertOwnsDomain(domain))) return null;
  await clearAllAssignments(domain);
  await expireDomainCache(domain);
  return true;
}

// Remove a single route assignment by ID.
export async function removeDomainRoute({ routeId }: { routeId: string }) {
  let identity = await getAuthIdentity();
  if (!identity) return null;

  let { data: domains } = await supabase
    .from("custom_domains")
    .select("custom_domain_routes(id, domain)")
    .eq("identity_id", identity.id);

  let route = (domains || [])
    .flatMap((d) => d.custom_domain_routes)
    .find((r) => r.id === routeId);
  if (!route) return null;

  await supabase.from("custom_domain_routes").delete().eq("id", routeId);
  await expireDomainCache(route.domain);

  return true;
}

// Deleting domains
// ================

// Fully delete a domain: clear all assignments, remove from DB, and remove from Vercel.
export async function deleteDomain({ domain }: { domain: string }) {
  if (!(await assertOwnsDomain(domain))) return null;

  await clearAllAssignments(domain);
  await Promise.all([
    supabase.from("custom_domains").delete().eq("domain", domain),
    vercel.projects.removeProjectDomain({
      idOrName: VERCEL_PROJECT,
      teamId: VERCEL_TEAM,
      domain,
    }),
    vercel.projects
      .removeProjectDomain({
        idOrName: VERCEL_PROJECT,
        teamId: VERCEL_TEAM,
        domain: `www.${domain}`,
      })
      .catch(() => {}),
  ]);
  await expireDomainCache(domain);

  return true;
}
