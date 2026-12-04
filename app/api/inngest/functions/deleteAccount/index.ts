import { inngest, events } from "../../client";
import { isPublicationCollection } from "src/utils/collectionHelpers";
import { planAccountDeletion } from "./planAccountDeletion";
import type {
  AccountDeletionOutcome,
  PdsDeletionResult,
} from "./accountDeletionTypes";
import { cancelProSubscription } from "./cancelProSubscription";
import {
  APPLY_WRITES_LIMIT,
  deletePdsTargets,
  listPdsTargets,
  mergePdsResults,
} from "./deletePDSRecords";
import { releaseDomains } from "./releaseDomains";
import {
  deleteAccountRows,
  expireAccountCaches,
  removeAccountStorage,
} from "./deleteDatabaseRecords";

export const delete_account = inngest.createFunction(
  {
    id: "delete-account",
    triggers: [events.adminAccountDeleteRequested],
    concurrency: [
      { key: "event.data.identityId", limit: 1 },
      { scope: "env", key: '"repo-" + event.data.did', limit: 1 },
    ],
  },
  async ({ event, step }): Promise<AccountDeletionOutcome> => {
    const { identityId, deletePdsRecords } = event.data;

    // get everything to delete
    const snapshot = await step.run("plan", () =>
      planAccountDeletion(identityId),
    );
    if (!snapshot) return { status: "not-found" };
    if (snapshot.plan.blockers.length)
      return { status: "blocked", blockers: snapshot.plan.blockers };
    const did = snapshot.plan.did;

    // Cancel thier leaflet pro subscription
    const proSubscriptionId = snapshot.proSubscriptionId;
    if (proSubscriptionId)
      await step.run("cancel-pro-subscription", () =>
        cancelProSubscription(proSubscriptionId),
      );

    // Delete leafet and relavent standard site files from the users PDS
    let pds: PdsDeletionResult | null = null;

    // list everything in the PDS we need to delete
    if (deletePdsRecords && did) {
      const targets = await step.run("list-pds-records", () =>
        listPdsTargets({
          did,
          leafletPublications: snapshot.leafletPublications,
          leafletDocuments: snapshot.leafletDocuments,
        }),
      );
      pds = { deleted: {}, failed: [] };

      // split the list into pubs and everything else
      const publications = targets.filter((t) =>
        isPublicationCollection(t.collection),
      );
      const everythingElse = targets.filter(
        (t) => !isPublicationCollection(t.collection),
      );

      // delete everything thats not a publication
      for (let i = 0; i < everythingElse.length; i += APPLY_WRITES_LIMIT) {
        const batch = everythingElse.slice(i, i + APPLY_WRITES_LIMIT);
        const result = await step.run(
          `delete-records-${i / APPLY_WRITES_LIMIT}`,
          () => deletePdsTargets(did, batch),
        );
        pds = mergePdsResults(pds, result);
      }

      // delete publications off the PDS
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

    // Release any domains they're using for publications or leaflets
    const domains = await step.run("release-domains", () =>
      releaseDomains(snapshot.domains),
    );

    // Delete in the database
    const { emailRenderKeys } = await step.run("delete-database-rows", () =>
      deleteAccountRows(snapshot, domains.released),
    );
    const storageErrors = await step.run(
      "remove-storage",
      async (): Promise<string[]> =>
        did ? removeAccountStorage(did, emailRenderKeys) : [],
    );
    await step.run("expire-caches", () => expireAccountCaches(snapshot));

    // Update the status of this deletion to complete!
    return {
      status: "deleted",
      pds,
      unreleasedDomains: domains.failed,
      storageErrors,
    };
  },
);
