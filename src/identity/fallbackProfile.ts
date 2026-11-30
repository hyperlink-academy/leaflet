import type { ProfileViewDetailed } from "@atproto/api/dist/client/types/app/bsky/actor/defs";
import { cache } from "react";
import { idResolver } from "./idResolver";

// The Bluesky AppView refuses profiles of accounts it has taken down or that
// are deactivated, even though their PDS and Leaflet content are fine. This
// stands in for that profile with what the DID document alone can say, so
// those authors can still see their profile and publish.
export const fallbackProfile = cache(async function fallbackProfile(
  did: string,
): Promise<ProfileViewDetailed> {
  let handle = await idResolver.did
    .resolveAtprotoData(did)
    .then((data) => data.handle)
    .catch(() => did);
  return { did, handle };
});
