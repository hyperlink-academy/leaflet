"use client";

import { useState } from "react";
import { ButtonPrimary } from "components/Buttons";
import { LoginContent } from "components/LoginButton";
import { DotLoader } from "components/utils/DotLoader";
import { deleteMyLeafletRecords } from "actions/deleteMyRecords";
import { buildOauthLoginUrl } from "src/utils/customDomain";
import type { PdsDeletionResult } from "src/admin/deleteAccount";

export function DeleteRecords(props: {
  did: string | null;
  loggedInAs: string | null;
  state: "logged-out" | "none" | "reauth" | "open" | "completed";
}) {
  let [running, setRunning] = useState(false);
  let [error, setError] = useState<string | null>(null);
  let [result, setResult] = useState<PdsDeletionResult | null>(null);

  let run = async () => {
    setRunning(true);
    setError(null);
    let res = await deleteMyLeafletRecords().catch((e) => ({
      ok: false as const,
      error: String(e),
    }));
    setRunning(false);
    if (!res.ok) return setError(res.error);
    setResult(res.value);
  };

  let done =
    props.state === "completed" ||
    (result !== null && result.failed.length === 0);

  return (
    <div className="w-screen min-h-screen flex place-items-center bg-bg-leaflet p-4">
      <div className="bg-bg-page mx-auto p-6 border border-border rounded-md flex flex-col gap-4 w-full max-w-md">
        <h2 className="text-primary">Delete your Leaflet records</h2>
        {props.state === "logged-out" ? (
          <>
            <p className="text-secondary text-sm">
              Log in with the Bluesky account you asked us to delete.
              You&apos;ll then be able to remove your Leaflet records from it.
            </p>
            <LoginContent
              pageView
              noEmailLogin
              redirectRoute="/delete-records"
            />
          </>
        ) : props.state === "reauth" ? (
          <>
            <p className="text-secondary text-sm">
              Your Bluesky login for {props.loggedInAs} has expired. Sign in
              again to continue.
            </p>
            <ButtonPrimary
              className="self-end"
              onClick={() =>
                window.location.assign(
                  buildOauthLoginUrl({
                    reauth: true,
                    redirect: window.location.href,
                    handle: props.did ?? undefined,
                  }),
                )
              }
            >
              Sign in again
            </ButtonPrimary>
          </>
        ) : props.state === "none" ? (
          <p className="text-secondary text-sm">
            There&apos;s no open deletion request for {props.loggedInAs}. If you
            asked us to delete a different account, log out and log in as that
            one. If this link has expired, ask us for a new one.
          </p>
        ) : done ? (
          <p className="text-secondary text-sm">
            Your Leaflet records have been deleted from {props.loggedInAs}.
            We&apos;ll finish removing your account on our side — there&apos;s
            nothing else you need to do.
          </p>
        ) : (
          <>
            <p className="text-secondary text-sm">
              This permanently deletes your Leaflet posts, publications,
              comments and other Leaflet records from{" "}
              <span className="font-bold">{props.loggedInAs}</span>. Records
              from other apps, including your Bluesky posts, aren&apos;t
              touched. It can&apos;t be undone.
            </p>
            {result && result.failed.length > 0 && (
              <div className="text-accent-1 text-sm">
                {result.failed.length} record
                {result.failed.length === 1 ? "" : "s"} couldn&apos;t be
                deleted. Try again, or let us know.
              </div>
            )}
            {error && <div className="text-accent-1 text-sm">{error}</div>}
            <ButtonPrimary
              className="self-end"
              disabled={running}
              onClick={run}
            >
              {running ? <DotLoader /> : "Delete my Leaflet records"}
            </ButtonPrimary>
          </>
        )}
      </div>
    </div>
  );
}
