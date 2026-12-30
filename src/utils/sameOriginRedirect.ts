// Resolves a caller-supplied return URL onto our own origin, keeping only its
// path, query and hash so it can't send the browser to another site.
export function sameOriginRedirect(returnUrl: string | null, origin: string) {
  const result = new URL("/", origin);
  if (!returnUrl || !URL.canParse(returnUrl, origin)) return result;
  const target = new URL(returnUrl, origin);
  if (target.protocol !== "https:" && target.protocol !== "http:")
    return result;
  // Assigned rather than re-parsed: a pathname like "//evil.example" parses as
  // a host.
  result.pathname = target.pathname;
  result.search = target.search;
  result.hash = target.hash;
  return result;
}
