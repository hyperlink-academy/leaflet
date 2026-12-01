import { useCallback } from "react";
import {
  useLeafletPublicationData,
  useLeafletPublicationPage,
} from "components/PageSWRDataProvider";
import { useEntity, useReplicache } from "src/replicache";
import { getPageBlocks } from "src/replicache/getBlocks";
import type { ClipboardDestination } from "src/utils/paste/htmlToBlocks";

export function useClipboardDestination() {
  const { rep, rootEntity } = useReplicache();
  const pub = useLeafletPublicationData().data?.publications;
  const publicationPage = !!useLeafletPublicationPage();
  const firstPage = useEntity(rootEntity, "root/page")[0]?.data.value;

  return useCallback(
    (parent: string, canvas = false): ClipboardDestination => {
      let membersOnly: ClipboardDestination["membersOnly"];
      const tierIds = (pub?.publication_membership_tiers ?? [])
        .filter((tier) => tier.active)
        .map((tier) => tier.id);
      if (
        rep &&
        !canvas &&
        !publicationPage &&
        parent === firstPage &&
        pub?.publication_membership_settings?.enabled &&
        !getPageBlocks(rep, parent).some(
          (b) => b.type === "members-only-delimiter",
        )
      ) {
        membersOnly = {
          tierIds,
          defaultAudience: tierIds.length ? "paid" : "subscribers",
        };
      }
      return {
        canvas,
        publicationPage,
        publication: pub?.uri,
        membersOnly,
        tierIds,
      };
    },
    [rep, publicationPage, firstPage, pub],
  );
}
