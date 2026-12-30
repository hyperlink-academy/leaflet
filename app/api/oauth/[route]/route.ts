import { subscribeToPublication } from "actions/publications/subscribeToPublication";
import { autoRepairEnabled } from "src/publicationLinkRepair/autoRepair";
import type { IdentityMetadata } from "src/utils/identityMetadata";
import { backfillAtprotoSubscriptionsForIdentity } from "src/subscriptions/atproto";
import { recommendAction } from "actions/recommendAction";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextRequest, NextResponse } from "next/server";
import {
  createOauthClient,
  describeOAuthError,
  restoreOAuthSession,
} from "src/atproto-oauth";
import {
  AUTH_TOKEN_COOKIE,
  resolveAuthToken,
  setAuthToken,
  setPendingMergeToken,
} from "src/auth";

import { supabaseServerClient } from "supabase/serverClient";
import { URLSearchParams } from "url";
import {
  ActionAfterSignIn,
  encodeActionToSearchParam,
  parseActionFromSearchParam,
} from "./afterSignInActions";
import { inngest } from "app/api/inngest/client";
import { idResolver } from "src/identity";
import { mergeEmailIdentityIntoAtpIdentity } from "src/mergeIdentity";
import { postAuthRedirect } from "src/postAuthRedirect";
import { buildOauthLoginUrl } from "src/utils/customDomain";
import {
  signupSourceProperties,
  trackUserEvent,
} from "src/activeUserAnalytics";

type OauthRequestClientState = {
  redirect: string | null;
  action: ActionAfterSignIn | null;
  // What the user typed, carried through so the callback log can name the
  // account even when the PDS never returns one.
  handle?: string;
  link?: boolean;
  // Auto-confirm a cross-identity merge instead of routing to /merge-accounts.
  // Set when the caller already showed an in-context "link this account?"
  // confirmation (e.g. the subscribe-flow LinkIdentityModal).
  autoMerge?: boolean;
  // Logging into an additional account from the switcher: the existing session
  // must be ignored entirely — no session reuse, and never link/attach/merge
  // the new DID into the identity that's currently signed in.
  addAccount?: boolean;
};

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ route: string; handle?: string }> },
) {
  const params = await props.params;
  let client = await createOauthClient();
  switch (params.route) {
    case "metadata":
      return NextResponse.json(client.clientMetadata);
    case "jwks":
      return NextResponse.json(client.jwks);
    case "login": {
      const searchParams = req.nextUrl.searchParams;
      const handle = searchParams.get("handle") as string;
      const signup = searchParams.get("signup") === "true";
      const link = searchParams.get("link") === "true";
      const autoMerge = searchParams.get("autoMerge") === "true";
      const addAccount = searchParams.get("addAccount") === "true";
      // Put originating page here! searchParams.get already percent-decodes
      // once, matching the single encode at the call sites — don't decode again.
      let redirect = searchParams.get("redirect_url");
      let action = parseActionFromSearchParam(searchParams.get("action"));
      // Forces the PDS round-trip even with a valid session — used to refresh an
      // expired atproto OAuth session whose leaflet auth_token is still good.
      const reauth = searchParams.get("reauth") === "true";

      // Already authenticated on the main site with a full atproto session: skip
      // the PDS round-trip and hand the session straight back to the originating
      // domain (handleAction delivers it cross-domain via postAuthRedirect).
      // Requires atp_did so email-only sessions still reach the PDS (e.g.
      // subscribe needs atproto); link/signup/reauth always fall through. If a
      // specific handle was requested, only reuse the session when it resolves
      // to that same identity — otherwise the user is choosing a different
      // account and must authenticate fresh.
      if (!link && !signup && !reauth && !addAccount) {
        let existing = await resolveAuthToken(
          (await cookies()).get(AUTH_TOKEN_COOKIE)?.value,
        );
        let sessionDid = existing?.identity.atp_did;
        // The leaflet auth_token outlives the atproto OAuth session it was
        // minted with (a refresh can be rejected and the session row deleted),
        // so a valid token alone would hand back a session whose atproto writes
        // all fail as "logged out". Reuse it only while the OAuth session still
        // restores; otherwise fall through to a full PDS login.
        if (
          existing &&
          sessionDid &&
          (!handle || (await resolveToDid(handle)) === sessionDid) &&
          (await restoreOAuthSession(sessionDid)).ok
        )
          return handleAction(
            action,
            redirect || "/",
            existing.tokenId,
            sessionDid,
          );
      }

      let state: OauthRequestClientState = {
        redirect,
        action,
        handle: handle || undefined,
        link,
        autoMerge,
        addAccount,
      };

      // Revoke any pending authentication requests if the connection is closed (optional)
      const ac = new AbortController();

      const flags = { handle, signup, link, addAccount, reauth };
      try {
        const url = await client.authorize(handle || "https://bsky.social", {
          scope:
            "atproto account:email?action=read include:pub.leaflet.authFullPermissions include:site.standard.authFull include:app.bsky.authCreatePosts include:app.bsky.authViewAll?aud=did:web:api.bsky.app%23bsky_appview rpc:parts.page.mention.search?aud=* blob:*/*",
          signal: ac.signal,
          state: JSON.stringify(state),
          ...(signup ? { prompt: "create" } : {}),
        });
        console.log("[oauth/login] authorize", {
          ...flags,
          issuer: url.origin,
        });
        return NextResponse.redirect(url);
      } catch (e) {
        console.error("[oauth/login] authorize failed", {
          ...flags,
          ...describeOAuthError(e),
        });
        throw e;
      }
    }
    case "callback": {
      const params = new URLSearchParams(req.url.split("?")[1]);

      let redirectPath = "/";
      try {
        const { session, state } = await client.callback(params);
        let s: OauthRequestClientState = JSON.parse(state || "{}");
        redirectPath = s.redirect || "/";
        console.log("[oauth/callback] authorized", {
          did: session.did,
          handle: s.handle,
          issuer: session.serverMetadata.issuer,
          link: s.link,
          addAccount: s.addAccount,
          scope: (await session.getTokenInfo()).scope,
        });
        let { data: identity } = await supabaseServerClient
          .from("identities")
          .select()
          .eq("atp_did", session.did)
          .single();

        const currentAuthToken = (await cookies()).get(
          AUTH_TOKEN_COOKIE,
        )?.value;
        let currentIdentity: {
          id: string;
          email: string | null;
          atp_did: string | null;
        } | null = null;
        if (currentAuthToken) {
          const { data: currentTokenRow } = await supabaseServerClient
            .from("email_auth_tokens")
            .select("confirmed, identities(id, email, atp_did)")
            .eq("id", currentAuthToken)
            .single();
          if (currentTokenRow?.confirmed)
            currentIdentity = currentTokenRow.identities;
        }

        // Adding a separate account alongside the current session: behave like
        // a fresh login. Every link/attach/merge branch below keys off
        // currentIdentity, so dropping it here disables them all at once.
        if (s.addAccount) currentIdentity = null;

        // Explicit link flow from the LoginModal for an email-only user. Never
        // fall through to a normal DID login — we must either attach the atp_did
        // to the existing email identity or route to /merge-accounts (or merge
        // inline if autoMerge is set).
        if (
          s.link &&
          currentIdentity &&
          currentIdentity.email &&
          !currentIdentity.atp_did
        ) {
          if (!identity) {
            await supabaseServerClient
              .from("identities")
              .update({ atp_did: session.did })
              .eq("id", currentIdentity.id);
            await backfillAtprotoSubscriptionsForIdentity(
              currentIdentity.id,
              session.did,
            );
            return handleAction(
              s.action,
              redirectPath,
              currentAuthToken ?? null,
            );
          }
          if (identity.id !== currentIdentity.id) {
            if (s.autoMerge) {
              const merged = await mergeEmailIdentityIntoAtpIdentity({
                sourceId: currentIdentity.id,
                targetId: identity.id,
              });
              if (merged.ok) {
                // Source identity is gone; clear it so the cross-identity
                // merge block below doesn't try to merge a deleted row.
                currentIdentity = null;
              } else {
                console.error(
                  "[oauth/callback] autoMerge failed:",
                  merged.error,
                );
                await stagePendingMerge(identity.id, redirectPath);
              }
            } else {
              await stagePendingMerge(identity.id, redirectPath);
              // Only reached if the token insert failed. Fall through to the
              // normal sign-in flow rather than blocking the user.
            }
          }
          // Same identity already linked — fall through to refresh session.
        }

        if (!identity) {
          if (currentIdentity && !currentIdentity.atp_did) {
            await supabaseServerClient
              .from("identities")
              .update({ atp_did: session.did })
              .eq("id", currentIdentity.id);
            await backfillAtprotoSubscriptionsForIdentity(
              currentIdentity.id,
              session.did,
            );
            return handleAction(
              s.action,
              redirectPath,
              currentAuthToken ?? null,
            );
          }
          const { data } = await supabaseServerClient
            .from("identities")
            .insert({ atp_did: session.did })
            .select()
            .single();
          identity = data;
          if (identity)
            trackUserEvent(
              { id: identity.id, atp_did: session.did },
              "signup",
              {
                method: "bluesky",
                ...signupSourceProperties({
                  action: s.action,
                  page: s.redirect,
                }),
              },
            );
        } else if (
          currentIdentity &&
          currentIdentity.id !== identity.id &&
          !currentIdentity.atp_did &&
          currentIdentity.email
        ) {
          // DID already has an identity row. Caller is currently signed in as a
          // *different* email-only identity. Either merge inline (autoMerge
          // means the caller already collected the user's confirmation) or
          // stage a pending merge for /merge-accounts.
          if (s.autoMerge) {
            const merged = await mergeEmailIdentityIntoAtpIdentity({
              sourceId: currentIdentity.id,
              targetId: identity.id,
            });
            if (!merged.ok) {
              console.error("[oauth/callback] autoMerge failed:", merged.error);
              await stagePendingMerge(identity.id, redirectPath);
            }
          } else {
            await stagePendingMerge(identity.id, redirectPath);
            // Only reached if the token insert failed — fall through.
          }
        }

        // Trigger migration if identity needs it
        const metadata = identity?.metadata as Record<string, unknown> | null;
        if (metadata?.needsStandardSiteMigration) {
          if (process.env.NODE_ENV === "production")
            await inngest.send({
              name: "user/migrate-to-standard",
              data: { did: session.did },
            });
        }

        const linkRepair = (metadata as IdentityMetadata | null)
          ?.publicationLinkRepair;
        if (linkRepair && autoRepairEnabled())
          await inngest
            .send({
              name: "user/repair-publication-links",
              data: {
                did: session.did,
                dryRun: false,
                automatic: true,
                ...(linkRepair === "all" ? {} : { publications: linkRepair }),
              },
            })
            // Still pending, so the next sign-in tries again.
            .catch((e) =>
              console.error("[oauth/callback] link repair not queued:", e),
            );

        let { data: token } = await supabaseServerClient
          .from("email_auth_tokens")
          .insert({
            identity: identity!.id,
            confirmed: true,
            confirmation_code: "",
          })
          .select()
          .single();
        if (token) await setAuthToken(token.id);

        return handleAction(
          s.action,
          redirectPath,
          token?.id ?? currentAuthToken ?? null,
        );
      } catch (e) {
        // `redirect()` throws a NEXT_REDIRECT error that Next.js needs to see
        // at the framework boundary — don't swallow it.
        if (
          e &&
          typeof e === "object" &&
          "digest" in e &&
          typeof (e as { digest?: unknown }).digest === "string" &&
          (e as { digest: string }).digest.startsWith("NEXT_REDIRECT")
        )
          throw e;
        let handle: string | undefined;
        try {
          const cbState = (e as { state?: string | null }).state;
          if (cbState) handle = JSON.parse(cbState).handle;
        } catch {}
        console.error("[oauth/callback] failed", {
          handle,
          iss: params.get("iss"),
          error: params.get("error"),
          error_description: params.get("error_description"),
          ...describeOAuthError(e),
        });
        redirect(redirectPath);
      }
    }
    default:
      return NextResponse.json({ error: "Invalid route" }, { status: 404 });
  }
}

// Mints a confirmed email_auth_token for `identityId`, stores it as the
// pending_merge_token cookie, and redirects to /merge-accounts. Throws on
// success (via `redirect()`), so callers only reach the line after the call
// when the token insert failed — at which point they should fall through to
// the normal sign-in flow rather than blocking the user.
const stagePendingMerge = async (identityId: string, redirectPath: string) => {
  const { data: targetToken, error } = await supabaseServerClient
    .from("email_auth_tokens")
    .insert({
      identity: identityId,
      confirmed: true,
      confirmation_code: "",
    })
    .select("id")
    .single();
  if (error)
    console.error("[oauth/callback] pending merge token insert failed:", error);
  if (!targetToken) return;
  await setPendingMergeToken(targetToken.id);
  redirect(`/merge-accounts?redirect=${encodeURIComponent(redirectPath)}`);
};

// Resolves a requested handle (or passthrough did) to a did so it can be
// compared against the current session's identity. Returns null when the handle
// can't be resolved, so the caller falls through to a fresh PDS login rather
// than reusing a session that may not match.
const resolveToDid = async (handle: string): Promise<string | null> => {
  let trimmed = handle.trim().replace(/^@/, "");
  if (!trimmed) return null;
  if (trimmed.startsWith("did:")) return trimmed;
  try {
    return (await idResolver.handle.resolve(trimmed)) ?? null;
  } catch {
    return null;
  }
};

const handleAction = async (
  action: ActionAfterSignIn | null,
  redirectPath: string,
  authTokenId: string | null,
  // The session-reuse fast-path skips the PDS round-trip, so a stale atproto
  // session surfaces here as a failed action. When set, force a fresh PDS
  // login for this DID and retry rather than dropping the user back with no
  // error — passing the DID (not just a flag) so the retry resolves their
  // actual PDS instead of defaulting to the bsky.social entryway.
  reauthDid: string | null = null,
) => {
  // Treat redirectPath as cross-domain only when it parses as an absolute
  // http(s) URL — the same notion of "absolute" postAuthRedirect uses. A bare
  // "://" substring test misreads a relative path that carries a URL in a query
  // value, then throws in `new URL`.
  let absoluteTarget: URL | null = null;
  try {
    let parsed = new URL(redirectPath);
    if (parsed.protocol === "http:" || parsed.protocol === "https:")
      absoluteTarget = parsed;
  } catch {}
  let url = absoluteTarget ?? new URL(redirectPath, "https://example.com");

  if (action?.action === "subscribe") {
    let result = await subscribeToPublication(
      action.publication,
      undefined,
      action.source,
    );
    if (!result.success) {
      if (reauthDid)
        return redirect(
          buildOauthLoginUrl({
            reauth: true,
            handle: reauthDid,
            action: encodeActionToSearchParam(action),
            redirect: redirectPath,
          }),
        );
      // Retry exhausted or a normal post-PDS failure — surface the error rather
      // than redirecting as though the subscribe had succeeded.
      url.searchParams.set("showSubscribeError", "true");
    } else {
      url.searchParams.set("showSubscribeSuccess", "true");
      url.searchParams.set("subscribed_pub", action.publication);
    }
  }

  if (action?.action === "recommend") {
    let result = await recommendAction({ document: action.document });
    if (!result.success) {
      if (reauthDid)
        return redirect(
          buildOauthLoginUrl({
            reauth: true,
            handle: reauthDid,
            action: encodeActionToSearchParam(action),
            redirect: redirectPath,
          }),
        );
      url.searchParams.set("showRecommendError", "true");
    } else {
      url.searchParams.set("showRecommendSuccess", "true");
    }
  }

  if (absoluteTarget)
    return redirect(await postAuthRedirect(url.toString(), authTokenId));
  let path = url.pathname;
  if (url.search) path += url.search;
  if (url.hash) path += url.hash;
  return redirect(path);
};
