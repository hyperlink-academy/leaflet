import { cache } from "react";
import { idResolver } from "src/identity";

// The first path segment may be a DID or a handle. Memoized per request so the
// metadata and the page body resolve it once; failures resolve to null and
// each caller treats an unresolvable handle as a 404.
export const resolveDid = cache(async function resolveDid(
  didOrHandle: string,
): Promise<string | null> {
  if (didOrHandle.startsWith("did:")) return didOrHandle;
  try {
    return (await idResolver.handle.resolve(didOrHandle)) ?? null;
  } catch {
    return null;
  }
});

// For pages that keep a handle in the address bar: the handle only counts
// once the DID it resolves to claims it back, so a stale or unclaimed alias
// can't show another account under that name.
// https://atproto.com/specs/handle#handle-resolution
export const resolveVerifiedDid = cache(async function resolveVerifiedDid(
  didOrHandle: string,
): Promise<string | null> {
  let did = await resolveDid(didOrHandle);
  if (!did || didOrHandle.startsWith("did:")) return did;
  try {
    let { handle } = await idResolver.did.resolveAtprotoData(did);
    return handle.toLowerCase() === didOrHandle.toLowerCase() ? did : null;
  } catch {
    return null;
  }
});
