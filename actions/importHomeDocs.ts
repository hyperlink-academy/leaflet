"use server";

import { drizzle } from "drizzle-orm/node-postgres";
import { inArray } from "drizzle-orm";
import { permission_token_on_homepage, permission_tokens } from "drizzle/schema";
import { pool } from "supabase/pool";
import { getAuthIdentity } from "src/auth";
import { isUuid } from "src/utils/isUuid";

const MAX_IMPORTED_DOCS = 500;

// The Bluesky counterpart to the import loginWithEmailToken does inline: an
// OAuth login leaves the site for the PDS, so the docs a reader made while
// logged out (kept in this browser's localStorage) are sent once the session
// is back. Ids that no longer name a token (a deleted leaflet) are dropped
// rather than failing the insert on the foreign key.
export async function importHomeDocs(tokenIds: string[]) {
  let identity = await getAuthIdentity();
  if (!identity) return { imported: 0 };
  let ids = [...new Set(tokenIds.filter(isUuid))].slice(0, MAX_IMPORTED_DOCS);
  if (ids.length === 0) return { imported: 0 };

  let db = drizzle(pool);
  let existing = await db
    .select({ id: permission_tokens.id })
    .from(permission_tokens)
    .where(inArray(permission_tokens.id, ids));
  if (existing.length === 0) return { imported: 0 };

  let inserted = await db
    .insert(permission_token_on_homepage)
    .values(existing.map((t) => ({ identity: identity.id, token: t.id })))
    .onConflictDoNothing()
    .returning({ token: permission_token_on_homepage.token });
  return { imported: inserted.length };
}
