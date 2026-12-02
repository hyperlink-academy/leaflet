"use server";

import { getAuthIdentity } from "src/auth";
import { supabaseServerClient } from "supabase/serverClient";
import { Ok, Err, type Result } from "src/result";
import { isAdminIdentity } from "src/adminAllowlist";
import { getProfiles, idResolver } from "src/identity";
import {
  importSubscribers,
  prepareCsv,
  type ColumnSelection,
  type ImportState,
  type ImportTotals,
} from "src/email-subscribers/import";

export type AdminImportError =
  | "unauthorized"
  | "invalid_input"
  | "publication_not_found"
  | "database_error";

export type AdminPublicationSearchResult = {
  uri: string;
  name: string;
  identity_did: string;
  handle: string | null;
  subscriberCount: number;
};

export type ImportPreview = {
  // CSV shape
  rowCount: number;
  unique: number;
  valid: number;
  withDate: number;
  optOut: number;
  invalid: number;
  invalidSamples: string[];
  // What a real run would do, planned against current DB state
  totals: ImportTotals;
};

async function getAdminIdentity() {
  let identity = await getAuthIdentity();
  if (!identity || !isAdminIdentity(identity.id)) return null;
  return identity;
}

export type AdminPublicationSearch = {
  // Set when the query named an account (a DID, or a handle that resolved):
  // its publications are listed apart from any name matches.
  account: {
    did: string;
    handle: string | null;
    publications: AdminPublicationSearchResult[];
  } | null;
  byName: AdminPublicationSearchResult[];
};

export async function searchPublications(
  query: string,
): Promise<Result<AdminPublicationSearch, AdminImportError>> {
  if (!(await getAdminIdentity())) return Err("unauthorized");

  let q = query.trim();
  if (!q) return Err("invalid_input");

  const select =
    "uri, name, identity_did, publication_email_subscribers(count)";
  type Match = {
    uri: string;
    name: string;
    identity_did: string;
    publication_email_subscribers: { count: number }[];
  };
  let accountDid: string | null = null;
  let accountMatches: Match[] = [];
  let nameMatches: Match[] = [];

  let byDid = async (did: string) => {
    let { data, error } = await supabaseServerClient
      .from("publications")
      .select(select)
      .eq("identity_did", did)
      .limit(50);
    if (error) throw error;
    return data ?? [];
  };

  try {
    if (q.startsWith("at://")) {
      let { data, error } = await supabaseServerClient
        .from("publications")
        .select(select)
        .eq("uri", q)
        .limit(10);
      if (error) throw error;
      nameMatches = data ?? [];
    } else if (q.startsWith("did:")) {
      accountDid = q;
      accountMatches = await byDid(q);
    } else {
      let { data, error } = await supabaseServerClient
        .from("publications")
        .select(select)
        .ilike("name", `%${q.replace(/[%_]/g, "\\$&")}%`)
        .limit(10);
      if (error) throw error;
      nameMatches = data ?? [];

      accountDid =
        (await idResolver.handle
          .resolve(q.replace(/^@/, ""))
          .catch(() => null)) ?? null;
      if (accountDid) {
        accountMatches = await byDid(accountDid);
        nameMatches = nameMatches.filter(
          (m) => !accountMatches.find((a) => a.uri === m.uri),
        );
      }
    }
  } catch {
    return Err("database_error");
  }

  let profiles = await getProfiles([
    ...new Set(
      [...accountMatches, ...nameMatches]
        .map((m) => m.identity_did)
        .concat(accountDid ? [accountDid] : []),
    ),
  ]);
  let toResult = (m: Match): AdminPublicationSearchResult => ({
    uri: m.uri,
    name: m.name,
    identity_did: m.identity_did,
    handle: profiles.get(m.identity_did)?.handle ?? null,
    subscriberCount: m.publication_email_subscribers[0]?.count ?? 0,
  });

  return Ok({
    account: accountDid
      ? {
          did: accountDid,
          handle: profiles.get(accountDid)?.handle ?? null,
          publications: accountMatches.map(toResult),
        }
      : null,
    byName: nameMatches.map(toResult),
  });
}

type ImportArgs = {
  publicationUri: string;
  csvText: string;
  state: ImportState;
  columns?: ColumnSelection;
};

function validColumnSelection(columns: ColumnSelection | undefined): boolean {
  if (!columns) return true;
  if (!Number.isInteger(columns.emailColumn) || columns.emailColumn < 0)
    return false;
  if (columns.dateColumn === null) return true;
  return (
    Number.isInteger(columns.dateColumn) &&
    columns.dateColumn >= 0 &&
    columns.dateColumn !== columns.emailColumn
  );
}

async function validateImportInput(
  args: ImportArgs,
): Promise<AdminImportError | null> {
  if (!args.publicationUri.trim() || !args.csvText.trim())
    return "invalid_input";
  if (args.state !== "confirmed" && args.state !== "pending")
    return "invalid_input";
  if (!validColumnSelection(args.columns)) return "invalid_input";

  let { data, error } = await supabaseServerClient
    .from("publications")
    .select("uri")
    .eq("uri", args.publicationUri)
    .maybeSingle();
  if (error) return "database_error";
  if (!data) return "publication_not_found";
  return null;
}

export async function dryRunEmailImport(
  args: ImportArgs,
): Promise<Result<ImportPreview, AdminImportError>> {
  if (!(await getAdminIdentity())) return Err("unauthorized");

  let invalidReason = await validateImportInput(args);
  if (invalidReason) return Err(invalidReason);

  let prepared = prepareCsv(args.csvText, args.columns);
  let totals = await importSubscribers({
    supabase: supabaseServerClient,
    publicationUri: args.publicationUri,
    rows: prepared.rows,
    state: args.state,
    dryRun: true,
    onError: (msg) => console.error("[admin/import-subscribers]", msg),
  });
  if (totals.failed > 0) return Err("database_error");

  return Ok({
    rowCount: prepared.rowCount,
    unique: prepared.rows.length + prepared.invalid.length,
    valid: prepared.rows.length,
    withDate: prepared.withDate,
    optOut: prepared.optOut,
    invalid: prepared.invalid.length,
    invalidSamples: prepared.invalid.slice(0, 10),
    totals,
  });
}

export async function runEmailImport(
  args: ImportArgs,
): Promise<Result<ImportTotals, AdminImportError>> {
  let admin = await getAdminIdentity();
  if (!admin) return Err("unauthorized");

  let invalidReason = await validateImportInput(args);
  if (invalidReason) return Err(invalidReason);

  let prepared = prepareCsv(args.csvText, args.columns);
  let totals = await importSubscribers({
    supabase: supabaseServerClient,
    publicationUri: args.publicationUri,
    rows: prepared.rows,
    state: args.state,
    dryRun: false,
    importedBy: admin.email ?? undefined,
    onError: (msg) => console.error("[admin/import-subscribers]", msg),
  });
  return Ok(totals);
}
