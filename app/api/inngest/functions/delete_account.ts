import { inngest, events } from "../client";
import { isPublicationCollection } from "src/utils/collectionHelpers";
import {
  APPLY_WRITES_LIMIT,
  cancelProSubscription,
  deleteAccountRows,
  deletePdsTargets,
  expireAccountCaches,
  listPdsTargets,
  mergePdsResults,
  planAccountDeletion,
  releaseDomains,
  removeAccountStorage,
  type AccountDeletionOutcome,
  type PdsDeletionResult,
} from "src/admin/deleteAccount";

// Started from the admin delete-account page, which reads the outcome back
// from this run's output.
export const delete_account = inngest.createFunction(
  {
    id: "delete-account",
    triggers: [events.adminAccountDeleteRequested],
    concurrency: [
      { key: "event.data.identityId", limit: 1 },
      // Shared with migrate_user_to_standard, which writes Leaflet records to
      // the same repo.
      { scope: "env", key: '"repo-" + event.data.did', limit: 1 },
    ],
  },
  async ({ event, step }): Promise<AccountDeletionOutcome> => {
    const { identityId, deletePdsRecords } = event.data;

    // Memoized, so retried steps work from what the account held before any
    // of its records were deleted.
    const snapshot = await step.run("plan", () =>
      planAccountDeletion(identityId),
    );
    if (!snapshot) return { status: "not-found" };
    if (snapshot.plan.blockers.length)
      return { status: "blocked", blockers: snapshot.plan.blockers };
    const did = snapshot.plan.did;

    // First, so a Stripe failure stops the run before anything is deleted.
    const proSubscriptionId = snapshot.proSubscriptionId;
    if (proSubscriptionId)
      await step.run("cancel-pro-subscription", () =>
        cancelProSubscription(proSubscriptionId),
      );

    let pds: PdsDeletionResult | null = null;
    if (deletePdsRecords && did) {
      const targets = await step.run("list-pds-records", () =>
        listPdsTargets({
          did,
          leafletPublications: snapshot.leafletPublications,
          leafletDocuments: snapshot.leafletDocuments,
        }),
      );
      // Publication records go last, and only once the rest are gone: the
      // appview deletes a publication's row when its record goes, and a run
      // started again after a failure needs that row to find the posts and
      // drafts that belong to it.
      const rest = targets.filter(
        (t) => !isPublicationCollection(t.collection),
      );
      const publications = targets.filter((t) =>
        isPublicationCollection(t.collection),
      );
      pds = { deleted: {}, failed: [] };
      for (let i = 0; i < rest.length; i += APPLY_WRITES_LIMIT) {
        const batch = rest.slice(i, i + APPLY_WRITES_LIMIT);
        const result = await step.run(
          `delete-records-${i / APPLY_WRITES_LIMIT}`,
          () => deletePdsTargets(did, batch),
        );
        pds = mergePdsResults(pds, result);
      }
      if (pds.failed.length === 0 && publications.length > 0) {
        const result = await step.run("delete-publication-records", () =>
          deletePdsTargets(did, publications),
        );
        pds = mergePdsResults(pds, result);
      }
      // The database step drops their OAuth session, so stop while another
      // run can still reach their PDS.
      if (pds.failed.length > 0) return { status: "pds-failed", pds };
    }

    const domains = await step.run("release-domains", () =>
      releaseDomains(snapshot.domains),
    );
    const { emailRenderKeys } = await step.run("delete-database-rows", () =>
      deleteAccountRows(snapshot, domains.released),
    );
    const storageErrors = await step.run(
      "remove-storage",
      async (): Promise<string[]> =>
        did ? removeAccountStorage(did, emailRenderKeys) : [],
    );
    await step.run("expire-caches", () => expireAccountCaches(snapshot));

    return {
      status: "deleted",
      pds,
      unreleasedDomains: domains.failed,
      storageErrors,
    };
  },
);
