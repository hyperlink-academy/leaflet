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
  return { did, handle: await verifiedHandle(did) };
});

// A DID document's handle is only a claim: it counts once the handle resolves
// back to the same DID, otherwise a stale claim could show someone else's
// handle. https://atproto.com/specs/handle#handle-resolution
async function verifiedHandle(did: string): Promise<string> {
  try {
    let { handle } = await idResolver.did.resolveAtprotoData(did);
    if ((await idResolver.handle.resolve(handle)) === did) return handle;
  } catch {}
  return did;
}
