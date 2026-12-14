import { cache } from "react";
import { idResolver, resolveDidOrHandle } from "src/identity";

// For pages that keep a handle in the address bar: the handle only counts
// once the DID it resolves to claims it back, so a stale or unclaimed alias
// can't show another account under that name.
// https://atproto.com/specs/handle#handle-resolution
export const resolveVerifiedDid = cache(async function resolveVerifiedDid(
  didOrHandle: string,
): Promise<string | null> {
  let did = await resolveDidOrHandle(didOrHandle);
  if (!did || didOrHandle.startsWith("did:")) return did;
  try {
    let { handle } = await idResolver.did.resolveAtprotoData(did);
    return handle.toLowerCase() === didOrHandle.toLowerCase() ? did : null;
  } catch {
    return null;
  }
});
