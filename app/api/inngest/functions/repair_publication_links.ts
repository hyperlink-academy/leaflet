import { AtpBaseClient } from "lexicons/api";
import { inngest, events } from "../client";
import { restoreOAuthSession } from "src/atproto-oauth";
import { readRepairableRecords } from "src/publicationLinkRepair/pds";
import { findMigrated } from "src/publicationLinkRepair/lookup";
import {
  legacyPublicationRefs,
  planLinkRepairs,
} from "src/publicationLinkRepair/plan";
import { applyLinkRepair } from "src/publicationLinkRepair/apply";
import { idResolver } from "src/identity";
import { setIdentityFlag } from "src/utils/setIdentityFlag";

const EVENT_BATCH = 500;

/**
 * Points one account's subscriptions, posts and recommendations at the
 * site.standard.publication that replaced a pub.leaflet.publication they still
 * link to. Dry run unless `dryRun` is explicitly false. Safe to run again: each
 * run plans from the live records.
 */
export const repair_publication_links = inngest.createFunction(
  {
    id: "repair_publication_links",
    concurrency: [{ limit: 5 }, { key: "event.data.did", limit: 1 }],
    triggers: [events.userRepairPublicationLinks],
  },
  async ({ event, step }) => {
    const { did } = event.data;
    const dryRun = event.data.dryRun !== false;

    const repairs = await step.run("plan", async () => {
      const { pds } = await idResolver.did.resolveAtprotoData(did);
      const records = await readRepairableRecords(did, pds);
      return planLinkRepairs(
        records,
        await findMigrated(legacyPublicationRefs(records)),
      );
    });
    if (dryRun) return { did, dryRun, repairs };

    const outcomes = { repaired: 0, deleted: 0, skipped: 0 };
    const failed: { uri: string; error: string }[] = [];
    for (const repair of repairs) {
      try {
        const result = await step.run(`repair-${repair.uri}`, async () => {
          const session = await restoreOAuthSession(did);
          if (!session.ok) return "signed_out" as const;
          const agent = new AtpBaseClient(
            session.value.fetchHandler.bind(session.value),
          );
          try {
            return await applyLinkRepair(agent, repair);
          } catch (e) {
            // Sessions granted before a collection was in our OAuth scope can't
            // write to it until the account signs in again.
            const status = (e as { status?: number }).status;
            if (status === 401 || status === 403) return "signed_out" as const;
            throw e;
          }
        });
        if (result === "signed_out") {
          await step.run("repair-at-next-sign-in", () =>
            setIdentityFlag(did, "needsPublicationLinkRepair", true),
          );
          return { did, dryRun, needsSignIn: true, outcomes, failed };
        }
        outcomes[result]++;
      } catch (e) {
        failed.push({
          uri: repair.uri,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    if (failed.length === 0)
      await step.run("clear-flag", () =>
        setIdentityFlag(did, "needsPublicationLinkRepair", false),
      );
    return { did, dryRun, outcomes, failed };
  },
);

export const repair_publication_links_batch = inngest.createFunction(
  {
    id: "repair_publication_links_batch",
    triggers: [events.publicationsRepairLinks],
  },
  async ({ event, step }) => {
    const dids = [...new Set(event.data.dids)];
    const dryRun = event.data.dryRun !== false;
    for (let i = 0; i < dids.length; i += EVENT_BATCH)
      await step.sendEvent(
        `send-${i}`,
        dids.slice(i, i + EVENT_BATCH).map((did) => ({
          name: "user/repair-publication-links" as const,
          data: { did, dryRun },
        })),
      );
    return { accounts: dids.length, dryRun };
  },
);
