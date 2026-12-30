import { AtUri } from "@atproto/syntax";
import { standardPublicationUri } from "src/utils/standardPublicationUri";

// Records that kept pointing at a legacy pub.leaflet.publication after its
// owner migrated to site.standard.publication. Pure: reading and writing live
// in ./pds and ./apply, so the same plan backs a dry run.

export const REPAIRABLE_COLLECTIONS = [
  "site.standard.graph.subscription",
  "site.standard.document",
  "pub.leaflet.graph.recommendations",
] as const;
type RepairableCollection = (typeof REPAIRABLE_COLLECTIONS)[number];

export type RepoRecord = { uri: string; value: Record<string, unknown> };

export type LinkRepair =
  | {
      action: "update";
      uri: string;
      // Legacy publication uri -> the migrated uri replacing it.
      links: Record<string, string>;
    }
  // A subscription whose repaired form another record already holds.
  | {
      action: "delete";
      uri: string;
      legacy: string;
      publication: string;
      keep: string;
    };

function isLegacyPublication(uri: unknown): uri is string {
  return typeof uri === "string" && standardPublicationUri(uri) !== uri;
}

function publicationRefs(record: RepoRecord): string[] {
  const { value } = record;
  const refs: unknown[] = [];
  switch (new AtUri(record.uri).collection as RepairableCollection) {
    case "site.standard.graph.subscription":
      refs.push(value.publication);
      break;
    case "site.standard.document":
      refs.push(value.site);
      break;
    case "pub.leaflet.graph.recommendations":
      refs.push(value.publication);
      if (Array.isArray(value.recommendations))
        refs.push(...value.recommendations);
  }
  return refs.filter((r): r is string => typeof r === "string");
}

export function legacyPublicationRefs(records: RepoRecord[]): string[] {
  return [
    ...new Set(records.flatMap(publicationRefs).filter(isLegacyPublication)),
  ];
}

// Posts and recommendations count only for publications in their author's own
// repo, as the appview has it. Anyone can subscribe to anything.
export function namesOwnPublication({ uri, value }: RepoRecord): boolean {
  const { host, collection } = new AtUri(uri);
  if (collection === "site.standard.graph.subscription") return true;
  const publication =
    collection === "site.standard.document" ? value.site : value.publication;
  return (
    typeof publication === "string" &&
    publication.startsWith("at://") &&
    new AtUri(publication).host === host
  );
}

// `migrated` holds the legacy uris whose site.standard publication exists;
// links to anything else are left alone.
export function planLinkRepairs(
  records: RepoRecord[],
  migrated: Set<string>,
): LinkRepair[] {
  const updates: LinkRepair[] = [];
  const deletes: LinkRepair[] = [];
  const subscriptionFor = new Map<string, string>();
  const ordered = [...records].sort((a, b) => (a.uri < b.uri ? -1 : 1));

  const isSubscription = (r: RepoRecord) =>
    new AtUri(r.uri).collection === "site.standard.graph.subscription";
  for (const record of ordered)
    if (isSubscription(record))
      for (const ref of publicationRefs(record))
        if (!isLegacyPublication(ref) && !subscriptionFor.has(ref))
          subscriptionFor.set(ref, record.uri);

  for (const record of ordered) {
    const stale = publicationRefs(record).filter((r) => migrated.has(r));
    if (stale.length === 0 || !namesOwnPublication(record)) continue;
    if (isSubscription(record)) {
      const publication = standardPublicationUri(stale[0]);
      const keep = subscriptionFor.get(publication);
      if (keep) {
        deletes.push({
          action: "delete",
          uri: record.uri,
          legacy: stale[0],
          publication,
          keep,
        });
        continue;
      }
      subscriptionFor.set(publication, record.uri);
    }
    updates.push({
      action: "update",
      uri: record.uri,
      links: Object.fromEntries(
        stale.map((r) => [r, standardPublicationUri(r)]),
      ),
    });
  }
  // A delete can depend on an update having repaired the record it keeps.
  return [...updates, ...deletes];
}

// The record with `links` applied, or null when none of them are in it (it was
// already repaired, or edited since the plan was made).
export function relinkRecord(
  record: RepoRecord,
  links: Record<string, string>,
): Record<string, unknown> | null {
  if (!publicationRefs(record).some((r) => r in links)) return null;
  const relink = (uri: unknown) =>
    typeof uri === "string" ? links[uri] ?? uri : uri;
  const { value } = record;
  switch (new AtUri(record.uri).collection as RepairableCollection) {
    case "site.standard.graph.subscription":
      return { ...value, publication: relink(value.publication) };
    case "site.standard.document":
      return { ...value, site: relink(value.site) };
    case "pub.leaflet.graph.recommendations": {
      const publication = relink(value.publication);
      const recommendations = Array.isArray(value.recommendations)
        ? value.recommendations
        : [];
      return {
        ...value,
        publication,
        recommendations: [...new Set(recommendations.map(relink))].filter(
          (r) => r !== publication,
        ),
      };
    }
  }
}

// Splits off repairs of subscriptions to publications the account isn't
// subscribed to on our side (see ./tables for why those are left alone).
export function splitUnsubscribed(
  repairs: LinkRepair[],
  subscribed: Set<string>,
): { repairs: LinkRepair[]; notSubscribed: string[] } {
  const isUnsubscribed = (repair: LinkRepair) => {
    if (repair.action === "delete") return !subscribed.has(repair.publication);
    return (
      new AtUri(repair.uri).collection === "site.standard.graph.subscription" &&
      !Object.values(repair.links).some((uri) => subscribed.has(uri))
    );
  };
  return {
    repairs: repairs.filter((r) => !isUnsubscribed(r)),
    notSubscribed: repairs.filter(isUnsubscribed).map((r) => r.uri),
  };
}
