import { getAuthIdentity } from "src/auth";
import { getProfiles } from "src/identity";
import { getDeletionRequest } from "src/admin/deleteAccount";
import { restoreOAuthSession } from "src/atproto-oauth";
import { DeleteRecords } from "./DeleteRecords";

export const maxDuration = 300;

export const metadata = {
  title: "Delete your Leaflet records",
};

export default async function DeleteRecordsPage() {
  let identity = await getAuthIdentity();
  let did = identity?.atp_did ?? null;
  let request = identity ? await getDeletionRequest(identity.id) : null;
  let handle = did ? (await getProfiles([did])).get(did)?.handle ?? null : null;
  let open =
    !!request &&
    !request.completedAt &&
    new Date(request.expiresAt) > new Date();
  // Their Leaflet login can outlive the atproto session the deletion runs on.
  let sessionOk = open && did ? (await restoreOAuthSession(did)).ok : true;
  return (
    <DeleteRecords
      did={did}
      loggedInAs={did ? handle ?? did : null}
      state={
        !did
          ? "logged-out"
          : request?.completedAt
            ? "completed"
            : open
              ? sessionOk
                ? "open"
                : "reauth"
              : "none"
      }
    />
  );
}
