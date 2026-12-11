import type { ReadonlyURLSearchParams } from "next/navigation";

export function replaceWithoutParams(
  router: { replace: (href: string, options?: { scroll?: boolean }) => void },
  pathname: string,
  searchParams: ReadonlyURLSearchParams,
  keys: string[],
  options?: { scroll?: boolean },
) {
  let next = new URLSearchParams(searchParams.toString());
  for (let key of keys) next.delete(key);
  let qs = next.toString();
  router.replace(qs ? `${pathname}?${qs}` : pathname, options);
}

// For client-only params the server render doesn't read. Reads the live URL
// rather than a useSearchParams snapshot, so effects stripping different
// params in the same commit don't re-add each other's, and skips the RSC
// refetch a router.replace would trigger.
export function stripParamsInPlace(keys: string[]) {
  let url = new URL(window.location.href);
  for (let key of keys) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", url);
}
