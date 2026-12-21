import type { AccountDomain } from "./accountDeletionTypes";
import { isProductionDomain } from "src/utils/isProductionDeployment";
import { vercel, VERCEL_PROJECT, VERCEL_TEAM } from "src/vercel";

async function removeProjectDomain(domain: string) {
  try {
    await vercel.projects.removeProjectDomain({
      idOrName: VERCEL_PROJECT,
      teamId: VERCEL_TEAM,
      domain,
    });
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode !== 404) throw e;
  }
}

// Takes the account's domains off the Vercel project so they can be used
// elsewhere (and default subdomains claimed again). Outside production the
// project is left alone: a local account's domain may be a real one.
export async function releaseDomains(
  domains: AccountDomain[],
): Promise<{ released: string[]; failed: string[] }> {
  let released: string[] = [];
  let failed: string[] = [];
  for (let { domain, userAdded } of domains) {
    if (!isProductionDomain()) {
      released.push(domain);
      continue;
    }
    try {
      await removeProjectDomain(domain);
      if (userAdded) await removeProjectDomain(`www.${domain}`).catch(() => {});
      released.push(domain);
    } catch (e) {
      console.error("[delete-account] removing domain from Vercel", domain, e);
      failed.push(domain);
    }
  }
  return { released, failed };
}
