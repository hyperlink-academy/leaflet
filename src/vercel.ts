import { Vercel } from "@vercel/sdk";

export const vercel = new Vercel({ bearerToken: process.env.VERCEL_TOKEN });
export const VERCEL_PROJECT = "prj_9jX4tmYCISnm176frFxk07fF74kG";
export const VERCEL_TEAM = "team_42xaJiZMTw9Sr7i0DcLTae9d";

function isNotFound(e: unknown) {
  let err = e as { statusCode?: number; body?: string; rawValue?: any };
  if (err?.statusCode === 404) return true;
  try {
    return (
      JSON.parse(err?.body ?? "")?.error?.code === "not_found" ||
      err?.rawValue?.error?.code === "not_found"
    );
  } catch {
    return err?.rawValue?.error?.code === "not_found";
  }
}

// Resolves when the domain is no longer on the project, including when it was
// never there. Throws on any other failure.
export async function removeProjectDomain(domain: string) {
  try {
    await vercel.projects.removeProjectDomain({
      idOrName: VERCEL_PROJECT,
      teamId: VERCEL_TEAM,
      domain,
    });
  } catch (e) {
    if (!isNotFound(e)) throw e;
  }
}
