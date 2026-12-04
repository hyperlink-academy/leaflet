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

export type Leaflet = { token: string; root_entity: string; entity_set: string };

export type AccountDomain = {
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

export type PdsTarget = { collection: string; rkey: string; uri: string };

export type PdsDeletionResult = {
  deleted: Record<string, number>;
  failed: { uri: string; error: string }[];
};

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
