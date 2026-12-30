import { AtpAgent } from "@atproto/api";
import { drizzle } from "drizzle-orm/node-postgres";
import { NonRetriableError, RetryAfterError } from "inngest";
import { AtpBaseClient } from "lexicons/api";
import { pool } from "supabase/pool";
import { inngest, events } from "../client";
import { restoreOAuthSession } from "src/atproto-oauth";
import { idResolver } from "src/identity";
import {
  applyLinkRepair,
  type RepairOutcome,
} from "src/publicationLinkRepair/apply";
import { autoRepairEnabled } from "src/publicationLinkRepair/autoRepair";
import {
  findMigrated,
  findSubscribedPublications,
} from "src/publicationLinkRepair/lookup";
import { readRepairableRecords } from "src/publicationLinkRepair/pds";
import {
  legacyPublicationRefs,
  planLinkRepairs,
  splitUnsubscribed,
} from "src/publicationLinkRepair/plan";
import { revalidateDocumentPaths } from "src/utils/revalidatePublication";
import {
  addPendingLinkRepair,
  clearPendingLinkRepair,
} from "src/utils/identityMetadata";

// Each account is one step of the batch, and Inngest allows 1000 per run.
const MAX_BATCH = 500;
const BATCH_CONCURRENCY = 20;

// Waits as long as a rate-limiting PDS asks before the step's next attempt.
async function respectRateLimit<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const { status, headers } = e as {
      status?: number;
      headers?: Record<string, string>;
    };
    if (status !== 429) throw e;
    const reset = Number(headers?.["ratelimit-reset"]);
    const wait =
      Number(headers?.["retry-after"]) ||
      (reset ? reset - Date.now() / 1000 : 60);
    throw new RetryAfterError(
      "Rate limited by PDS",
      Math.min(Math.max(wait, 5), 3600) * 1000,
    );
  }
}

/**
 * Points one account's subscriptions, posts and recommendations at the
 * site.standard.publication that replaced a pub.leaflet.publication they still
 * link to, or only at the replacements for `publications` (legacy uris) when
 * given. Dry run unless `dryRun` is explicitly false. Safe to run again: each
 * run plans from the live records.
 */
export const repair_publication_links = inngest.createFunction(
  {
    id: "repair_publication_links",
    concurrency: [{ limit: 5 }, { key: "event.data.did", limit: 1 }],
    throttle: { limit: 60, period: "1m" },
    triggers: [events.userRepairPublicationLinks],
  },
  async ({ event, step }) => {
    const { did, publications, automatic } = event.data;
    const dryRun = event.data.dryRun !== false;
    if (automatic && !autoRepairEnabled())
      return { did, dryRun, status: "auto_repair_off" as const };

    const { repairs, notSubscribed } = await step.run("plan", () =>
      respectRateLimit(async () => {
        const { pds } = await idResolver.did.resolveAtprotoData(did);
        const records = await readRepairableRecords(did, pds);
        const legacy = legacyPublicationRefs(records).filter(
          (uri) => !publications || publications.includes(uri),
        );
        return splitUnsubscribed(
          planLinkRepairs(records, await findMigrated(legacy)),
          await findSubscribedPublications(did),
        );
      }),
    );
    if (dryRun)
      return {
        did,
        dryRun,
        status: "planned" as const,
        repairs,
        notSubscribed,
      };

    const outcomes: Partial<Record<RepairOutcome, number>> =
      notSubscribed.length > 0 ? { not_subscribed: notSubscribed.length } : {};
    const failed: { uri: string; error: string }[] = [];
    let signedOut = false;
    for (const repair of repairs) {
      try {
        const result = await step.run(`repair-${repair.uri}`, () =>
          respectRateLimit(async () => {
            const session = await restoreOAuthSession(did);
            if (!session.ok) return "signed_out" as const;
            try {
              return await applyLinkRepair(
                {
                  agent: new AtpBaseClient(
                    session.value.fetchHandler.bind(session.value),
                  ),
                  db: drizzle(pool),
                  latestCommit: async () => {
                    const { pds } =
                      await idResolver.did.resolveAtprotoData(did);
                    const { data } = await new AtpAgent({
                      service: pds,
                    }).com.atproto.sync.getLatestCommit({ did });
                    return data.cid;
                  },
                },
                repair,
              );
            } catch (e) {
              // Sessions granted before a collection was in our OAuth scope
              // can't write to it until the account signs in again.
              const status = (e as { status?: number }).status;
              if (status === 401 || status === 403)
                return "signed_out" as const;
              throw e;
            }
          }),
        );
        if (result === "signed_out") {
          signedOut = true;
          break;
        }
        outcomes[result] = (outcomes[result] ?? 0) + 1;
        if (
          result === "repaired" &&
          repair.uri.includes("/site.standard.document/")
        )
          await step.run(`revalidate-${repair.uri}`, () =>
            revalidateDocumentPaths(repair.uri),
          );
      } catch (e) {
        failed.push({
          uri: repair.uri,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    const pending =
      signedOut &&
      (await step.run("repair-at-next-sign-in", () =>
        addPendingLinkRepair(drizzle(pool), did, publications),
      ));
    // Everything that failed is still in the next plan.
    if (failed.length > 0)
      throw new NonRetriableError(
        `${failed.length} of ${repairs.length} repairs failed for ${did}${
          signedOut ? ", which also needs to sign in" : ""
        }: ${JSON.stringify({ failed, outcomes })}`,
      );
    if (signedOut)
      return {
        did,
        dryRun,
        // Without an identity there's nothing to resume from at sign-in.
        status: pending ? ("needs_sign_in" as const) : ("no_identity" as const),
        outcomes,
      };
    await step.run("clear-pending", () =>
      clearPendingLinkRepair(drizzle(pool), did, publications),
    );
    return { did, dryRun, status: "done" as const, outcomes };
  },
);

/**
 * Runs the repair over up to 500 accounts and reports what happened to each.
 */
export const repair_publication_links_batch = inngest.createFunction(
  {
    id: "repair_publication_links_batch",
    triggers: [events.publicationsRepairLinks],
  },
  async ({ event, step }) => {
    const { publications, automatic } = event.data;
    const dids = [...new Set(event.data.dids)];
    const dryRun = event.data.dryRun !== false;
    if (automatic && !autoRepairEnabled())
      return { dryRun, status: "auto_repair_off" as const };
    if (dids.length > MAX_BATCH)
      throw new NonRetriableError(
        `${dids.length} accounts is over the limit of ${MAX_BATCH} per batch`,
      );

    const accounts: Record<string, unknown> = {};
    const totals: Record<string, number> = {};
    const count = (key: string, n = 1) =>
      (totals[key] = (totals[key] ?? 0) + n);
    for (let i = 0; i < dids.length; i += BATCH_CONCURRENCY)
      await Promise.all(
        dids.slice(i, i + BATCH_CONCURRENCY).map(async (did) => {
          try {
            const result = await step.invoke(`repair-${did}`, {
              function: repair_publication_links,
              data: { did, dryRun, publications, automatic },
            });
            count(`accounts ${result.status}`);
            if ("repairs" in result) {
              const actions: Record<string, number> = {};
              for (const { action } of result.repairs) {
                actions[action] = (actions[action] ?? 0) + 1;
                count(`planned ${action}`);
              }
              if (result.notSubscribed.length > 0) {
                actions.not_subscribed = result.notSubscribed.length;
                count("planned not_subscribed", result.notSubscribed.length);
              }
              accounts[did] = actions;
            } else {
              const outcomes = "outcomes" in result ? result.outcomes : {};
              for (const [outcome, n] of Object.entries(outcomes))
                count(outcome, n);
              accounts[did] = { status: result.status, ...outcomes };
            }
          } catch (e) {
            count("accounts failed");
            accounts[did] = {
              status: "failed",
              error: e instanceof Error ? e.message : String(e),
            };
          }
        }),
      );
    return { dryRun, totals, accounts };
  },
);
