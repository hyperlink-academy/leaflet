"use client";

import { useEffect, useState } from "react";
import { ButtonPrimary, ButtonSecondary } from "components/Buttons";
import { Checkbox } from "components/Checkbox";
import { Input } from "components/Input";
import { DotLoader } from "components/utils/DotLoader";
import {
  findAccountToDelete,
  getAccountDeletionRun,
  startAccountDeletion,
  type AccountDeletionRun,
  type AccountToDelete,
} from "actions/admin/deleteAccount";
import type { PdsDeletionResult } from "app/api/inngest/functions/deleteAccount/accountDeletionTypes";

type Run = { identityId: string; eventId: string };
type RunStatus = AccountDeletionRun | { state: "unknown"; error: string };

export function AdminDeleteAccount() {
  let [query, setQuery] = useState("");
  let [searching, setSearching] = useState(false);
  let [searchError, setSearchError] = useState<string | null>(null);
  let [account, setAccount] = useState<AccountToDelete | null>(null);
  let [databaseOnly, setDatabaseOnly] = useState(false);
  let [confirmText, setConfirmText] = useState("");
  let [starting, setStarting] = useState(false);
  let [startError, setStartError] = useState<string | null>(null);
  let [run, setRun] = useState<Run | null>(null);
  let [status, setStatus] = useState<RunStatus | null>(null);

  useEffect(() => {
    if (!run) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let poll = async () => {
      let res = await getAccountDeletionRun(run.eventId).catch((e) => ({
        ok: false as const,
        error: String(e),
      }));
      if (cancelled) return;
      if (!res.ok) {
        setStatus({ state: "unknown", error: res.error });
        timer = setTimeout(poll, 10_000);
        return;
      }
      setStatus(res.value);
      if (res.value.state === "running") timer = setTimeout(poll, 3_000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [run]);

  let running =
    starting || status?.state === "running" || status?.state === "unknown";

  let search = async () => {
    let q = query.trim();
    if (!q || searching || running) return;
    setSearching(true);
    setSearchError(null);
    setAccount(null);
    setDatabaseOnly(false);
    setConfirmText("");
    setStartError(null);
    setRun(null);
    setStatus(null);
    let res = await findAccountToDelete(q).catch((e) => ({
      ok: false as const,
      error: String(e),
    }));
    setSearching(false);
    if (!res.ok) return setSearchError(res.error);
    setAccount(res.value);
  };

  let start = async (identityId: string, deletePdsRecords: boolean) => {
    setStarting(true);
    setStartError(null);
    let res = await startAccountDeletion(identityId, {
      deletePdsRecords,
    }).catch((e) => ({ ok: false as const, error: String(e) }));
    setStarting(false);
    if (!res.ok) return setStartError(res.error);
    setStatus({ state: "running" });
    setRun({ identityId, eventId: res.value.eventId });
  };

  let confirmWord = account
    ? account.handle ?? account.did ?? account.email ?? ""
    : "";
  let skipPds = !account?.did || databaseOnly;
  let deleted =
    status?.state === "finished" && status.outcome.status === "deleted";
  let canDelete =
    !!account &&
    account.blockers.length === 0 &&
    (skipPds || account.canDeletePdsRecords) &&
    confirmText.trim() === confirmWord &&
    !running &&
    !deleted;

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col gap-8 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h2>Delete account</h2>
        <div className="text-secondary leading-snug">
          Permanently removes an account and everything tied to it from
          Leaflet&apos;s database and storage, and deletes its pub.leaflet
          records from its PDS. Of its site.standard records, only those tied to
          Leaflet are deleted: its publications made in Leaflet and their posts,
          and its subscriptions to and recommends of Leaflet publications.
          Records from other apps are left alone. This can&apos;t be undone.
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h3>Account</h3>
        <div className="input-with-border py-0! flex items-center gap-2 w-full">
          <Input
            className="appearance-none! grow outline-none! min-w-0 py-1!"
            placeholder="handle.bsky.social, did:plc:…, or email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                search();
              }
            }}
          />
          <ButtonSecondary
            compact
            type="button"
            disabled={!query.trim() || searching || running}
            onClick={search}
          >
            {searching ? <DotLoader /> : "Find"}
          </ButtonSecondary>
        </div>
        {searchError && (
          <div className="text-accent-1 text-sm">{searchError}</div>
        )}
      </div>

      {account && (
        <>
          <AccountSummary account={account} />

          {account.blockers.length > 0 && (
            <div className="flex flex-col gap-1 text-sm text-accent-1">
              <div className="font-bold">Can&apos;t delete yet</div>
              {account.blockers.map((b) => (
                <div key={b}>{b}</div>
              ))}
            </div>
          )}
          {account.warnings.length > 0 && (
            <div className="flex flex-col gap-1 text-sm text-secondary">
              {account.warnings.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>
          )}

          {account.did &&
            !account.canDeletePdsRecords &&
            account.blockers.length === 0 && (
              <div className="flex flex-col gap-2 text-sm">
                <div className="text-accent-1">
                  Their login session has expired, so their PDS records
                  can&apos;t be deleted as them. Send them this link to log in
                  again, then find the account here again. Or delete from the
                  database only.
                </div>
                {account.loginUrl && <CopyLink url={account.loginUrl} />}
                <Checkbox
                  small
                  checked={databaseOnly}
                  onChange={(e) => setDatabaseOnly(e.target.checked)}
                >
                  Delete from the database only. Their records stay on their
                  PDS, and any they update later will be indexed again.
                </Checkbox>
              </div>
            )}

          {account.blockers.length === 0 && (
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-tertiary">
                  Type <span className="font-mono">{confirmWord}</span> to
                  confirm
                </span>
                <Input
                  className="input-with-border"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  autoComplete="off"
                />
              </label>
              <ButtonPrimary
                className="self-start"
                disabled={!canDelete}
                onClick={() => canDelete && start(account.identityId, !skipPds)}
              >
                {running ? <DotLoader /> : "Delete account"}
              </ButtonPrimary>
              {startError && (
                <div className="text-accent-1 text-sm">{startError}</div>
              )}
            </div>
          )}

          {run && status && run.identityId === account.identityId && (
            <RunReport
              run={run}
              status={status}
              busy={running}
              onRetry={(deletePdsRecords) =>
                start(run.identityId, deletePdsRecords)
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function CopyLink(props: { url: string }) {
  return (
    <div className="flex items-center gap-2">
      <Input
        className="input-with-border grow font-mono text-xs"
        readOnly
        value={props.url}
        onFocus={(e) => e.target.select()}
      />
      <ButtonSecondary
        compact
        onClick={() => navigator.clipboard.writeText(props.url)}
      >
        Copy
      </ButtonSecondary>
    </div>
  );
}

function AccountSummary(props: { account: AccountToDelete }) {
  let a = props.account;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5 border border-border-light rounded-md px-3 py-2 text-sm">
        <div className="font-bold text-primary">
          {a.handle ? `@${a.handle}` : a.email ?? a.did}
        </div>
        {a.did && (
          <div className="text-tertiary text-xs font-mono">{a.did}</div>
        )}
        {a.email && <div className="text-tertiary text-xs">{a.email}</div>}
      </div>
      <div className="text-sm text-secondary flex flex-col gap-1">
        <div>
          {a.documentCount} published post{a.documentCount === 1 ? "" : "s"} and{" "}
          {a.leafletsToDelete} leaflet
          {a.leafletsToDelete === 1 ? "" : "s"} will be deleted.
        </div>
        {a.leafletsShared > 0 && (
          <div className="text-tertiary">
            {a.leafletsShared} leaflet{a.leafletsShared === 1 ? " is" : "s are"}{" "}
            shared with other accounts, so{" "}
            {a.leafletsShared === 1 ? "it stays" : "they stay"}; only this
            account&apos;s access is removed.
          </div>
        )}
      </div>
      {a.publications.length > 0 && (
        <div className="flex flex-col gap-1 text-sm">
          <div className="font-bold text-primary">Publications</div>
          {a.publications.map((p) => (
            <div key={p.uri} className="flex flex-col">
              <span>
                {p.name}{" "}
                <span className="text-tertiary text-xs">
                  {p.leaflet
                    ? "made in Leaflet — its site.standard records are deleted"
                    : "from another app — its site.standard records are kept"}
                </span>
              </span>
              <span className="text-tertiary text-xs font-mono truncate">
                {p.uri}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RunReport(props: {
  run: Run;
  status: RunStatus;
  busy: boolean;
  onRetry: (deletePdsRecords: boolean) => void;
}) {
  let s = props.status;
  let eventNote = (
    <div className="text-tertiary text-xs">
      Inngest event <span className="font-mono">{props.run.eventId}</span>
    </div>
  );
  if (s.state === "running")
    return (
      <div className="flex flex-col gap-1 text-sm">
        <div className="text-tertiary">
          Deleting… This runs in the background, so it carries on if you leave
          this page.
        </div>
        {eventNote}
      </div>
    );
  if (s.state === "unknown")
    return (
      <div className="flex flex-col gap-1 text-sm">
        <div className="text-accent-1">
          Couldn&apos;t read how the deletion is going: {s.error}. It carries on
          in the background; follow it in Inngest.
        </div>
        {eventNote}
      </div>
    );
  if (s.state === "failed")
    return (
      <div className="flex flex-col gap-1 text-sm">
        <div className="text-accent-1">
          The deletion stopped with an error: {s.error}. Find the account again
          to see what&apos;s left.
        </div>
        {eventNote}
      </div>
    );

  let o = s.outcome;
  return (
    <div className="flex flex-col gap-2 text-sm">
      {o.status === "not-found" && (
        <div className="text-accent-1">
          The account was already gone when the deletion started.
        </div>
      )}
      {o.status === "blocked" && (
        <div className="flex flex-col gap-1 text-accent-1">
          <div className="font-bold">Nothing was deleted</div>
          {o.blockers.map((b) => (
            <div key={b}>{b}</div>
          ))}
        </div>
      )}
      {o.status === "pds-failed" && (
        <div className="flex flex-col gap-2">
          <PdsSummary result={o.pds} />
          <div className="text-accent-1">
            Some PDS records couldn&apos;t be deleted. Their publication records
            and everything in the database are still there, so you can try
            again.
          </div>
          <div className="flex gap-2">
            <ButtonSecondary
              disabled={props.busy}
              onClick={() => props.onRetry(true)}
            >
              Try again
            </ButtonSecondary>
            <ButtonSecondary
              disabled={props.busy}
              onClick={() => props.onRetry(false)}
            >
              Delete from the database anyway
            </ButtonSecondary>
          </div>
        </div>
      )}
      {o.status === "deleted" && (
        <div className="flex flex-col gap-1">
          {o.pds && <PdsSummary result={o.pds} />}
          <div className="font-bold text-primary">Account deleted.</div>
          {o.unreleasedDomains.map((d) => (
            <div key={d} className="text-accent-1 text-xs">
              <span className="font-mono">{d}</span> couldn&apos;t be removed
              from the Vercel project; remove it there by hand.
            </div>
          ))}
          {o.storageErrors.map((e) => (
            <div key={e} className="text-accent-1 text-xs">
              Storage cleanup: {e}
            </div>
          ))}
        </div>
      )}
      {eventNote}
    </div>
  );
}

function PdsSummary(props: { result: PdsDeletionResult }) {
  let entries = Object.entries(props.result.deleted);
  return (
    <div className="flex flex-col gap-1">
      {entries.length > 0 ? (
        <div className="text-secondary">Deleted from their PDS:</div>
      ) : (
        props.result.failed.length === 0 && (
          <div className="text-secondary">
            There were no PDS records to delete.
          </div>
        )
      )}
      {entries.map(([collection, n]) => (
        <div key={collection} className="text-tertiary text-xs">
          <span className="font-mono">{collection}</span> × {n}
        </div>
      ))}
      {props.result.failed.map((f) => (
        <div key={f.uri} className="text-accent-1 text-xs">
          <span className="font-mono">{f.uri}</span>: {f.error}
        </div>
      ))}
    </div>
  );
}
