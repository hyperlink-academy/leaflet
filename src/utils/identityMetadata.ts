import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { identities } from "drizzle/schema";

// Work to pick up at an account's next sign-in, when there's a live OAuth
// session to do it with (see the OAuth callback).
export type IdentityMetadata = {
  needsStandardSiteMigration?: true;
  // Publications (legacy uris) whose links need repair, or "all".
  publicationLinkRepair?: "all" | string[];
};

// The keys share one column and different jobs write them, so changes are made
// to the locked row. Resolves to false when the account has no identity.
export async function updateIdentityMetadata(
  db: NodePgDatabase,
  did: string,
  update: (metadata: IdentityMetadata) => IdentityMetadata,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [identity] = await tx
      .select({ metadata: identities.metadata })
      .from(identities)
      .where(eq(identities.atp_did, did))
      .for("update");
    if (!identity) return false;
    const updated = Object.fromEntries(
      Object.entries(
        update((identity.metadata as IdentityMetadata | null) ?? {}),
      ).filter(([, value]) => value !== undefined),
    );
    await tx
      .update(identities)
      .set({ metadata: Object.keys(updated).length > 0 ? updated : null })
      .where(eq(identities.atp_did, did));
    return true;
  });
}

export function setNeedsStandardSiteMigration(
  db: NodePgDatabase,
  did: string,
  needed: boolean,
) {
  return updateIdentityMetadata(db, did, (metadata) => ({
    ...metadata,
    needsStandardSiteMigration: needed ? true : undefined,
  }));
}

export function addPendingLinkRepair(
  db: NodePgDatabase,
  did: string,
  publications: string[] | undefined,
) {
  return updateIdentityMetadata(db, did, (metadata) => {
    const pending = metadata.publicationLinkRepair;
    return {
      ...metadata,
      publicationLinkRepair:
        !publications || pending === "all"
          ? "all"
          : [...new Set([...(pending ?? []), ...publications])],
    };
  });
}

export function clearPendingLinkRepair(
  db: NodePgDatabase,
  did: string,
  publications: string[] | undefined,
) {
  return updateIdentityMetadata(db, did, (metadata) => {
    const pending = metadata.publicationLinkRepair;
    if (!publications || !pending)
      return { ...metadata, publicationLinkRepair: undefined };
    if (pending === "all") return metadata;
    const left = pending.filter((p) => !publications.includes(p));
    return {
      ...metadata,
      publicationLinkRepair: left.length > 0 ? left : undefined,
    };
  });
}
