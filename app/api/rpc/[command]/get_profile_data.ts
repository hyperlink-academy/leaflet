import { PUBLIC_PUBLICATION_COLUMNS } from "src/utils/publicPublicationColumns";
import { z } from "zod";
import { makeRoute } from "../lib";
import type { Env } from "./route";
import { idResolver } from "src/identity";
import { supabaseServerClient } from "supabase/serverClient";
import { Agent } from "@atproto/api";
import { getAuthIdentity } from "src/auth";
import { restoreOAuthSession } from "src/atproto-oauth";
import {
  normalizePublicationRow,
  hasValidPublication,
} from "src/utils/normalizeRecords";
import { deduplicateByUri } from "src/utils/deduplicateRecords";

export type GetProfileDataReturnType = Awaited<
  ReturnType<(typeof get_profile_data)["handler"]>
>;

const PUBLIC_PROFILE_TIMEOUT_MS = 3000;
const VIEWER_PROFILE_DEADLINE_MS = 1500;

// Resolves to undefined if `promise` rejects or hasn't settled by `ms`.
function withDeadline<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise.catch(() => undefined),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export const get_profile_data = makeRoute({
  route: "get_profile_data",
  input: z.object({
    didOrHandle: z.string(),
  }),
  handler: async ({ didOrHandle }, { supabase }: Pick<Env, "supabase">) => {
    // Resolve handle to DID if necessary
    let did = didOrHandle;

    if (!didOrHandle.startsWith("did:")) {
      const resolved = await idResolver.handle.resolve(didOrHandle);
      if (!resolved) {
        throw new Error("Could not resolve handle to DID");
      }
      did = resolved;
    }
    const publicAgent = new Agent({ service: "https://public.api.bsky.app" });
    let publicProfileReq = publicAgent.app.bsky.actor
      .getProfile(
        { actor: did },
        { signal: AbortSignal.timeout(PUBLIC_PROFILE_TIMEOUT_MS) },
      )
      .then(
        (res) => res.data,
        () => undefined,
      );
    // The viewer's session only adds their known followers, or stands in when
    // the public lookup fails. It goes through their PDS and can stall on a
    // token refresh, so it gets a short deadline and never holds the page.
    let viewerProfileReq = withDeadline(
      getAuthIdentity().then(async (identity) => {
        if (!identity?.atp_did) return undefined;
        const restored = await restoreOAuthSession(identity.atp_did);
        if (!restored.ok) return undefined;
        return new Agent(restored.value).app.bsky.actor
          .getProfile({ actor: did })
          .then((res) => res.data);
      }),
      VIEWER_PROFILE_DEADLINE_MS,
    );
    let profileReq = Promise.all([publicProfileReq, viewerProfileReq]).then(
      ([publicProfile, viewerProfile]) =>
        publicProfile
          ? viewerProfile
            ? { ...publicProfile, viewer: viewerProfile.viewer }
            : publicProfile
          : viewerProfile,
    );

    let publicationsReq = supabase
      .from("publications")
      .select(PUBLIC_PUBLICATION_COLUMNS)
      .eq("identity_did", did);

    let contributorPublicationsReq = supabase
      .from("publication_contributors")
      .select(
        `publications!publication_contributors_publication_uri_fkey(${PUBLIC_PUBLICATION_COLUMNS})`,
      )
      .eq("contributor_did", did)
      .eq("confirmed", true);

    let [profile, { data: rawPublications }, { data: contributorRows }] =
      await Promise.all([
        profileReq,
        publicationsReq,
        contributorPublicationsReq,
      ]);

    // Deduplicate records that may exist under both pub.leaflet and site.standard namespaces
    const publications = deduplicateByUri([
      ...(rawPublications || []),
      ...(contributorRows || []).flatMap((r) =>
        r.publications ? [r.publications] : [],
      ),
    ]);

    const normalizedPublications = publications
      .map(normalizePublicationRow)
      .filter(hasValidPublication)
      .filter((p) => p.record.preferences?.showInDiscover !== false);

    return {
      result: {
        profile,
        publications: normalizedPublications,
      },
    };
  },
});
