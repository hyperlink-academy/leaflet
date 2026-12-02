"use client";

import { useState } from "react";
import { ButtonPrimary, ButtonSecondary } from "components/Buttons";
import { Checkbox } from "components/Checkbox";
import { Input } from "components/Input";
import { DotLoader } from "components/utils/DotLoader";
import {
  createAccountDeletionLink,
  deleteAccountDatabase,
  deleteAccountPdsRecords,
  findAccountToDelete,
  type AccountToDelete,
} from "actions/admin/deleteAccount";
import type { PdsDeletionResult } from "src/admin/deleteAccount";

type Progress =
  | { state: "pds" }
  | { state: "pds-failed"; result?: PdsDeletionResult; error?: string }
  | { state: "database"; pds?: PdsDeletionResult }
  | { state: "database-failed"; pds?: PdsDeletionResult; error: string }
  | { state: "done"; pds?: PdsDeletionResult; storageErrors: string[] };

export function AdminDeleteAccount() {
  let [query, setQuery] = useState("");
  let [searching, setSearching] = useState(false);
  let [searchError, setSearchError] = useState<string | null>(null);
  let [account, setAccount] = useState<AccountToDelete | null>(null);
  let [databaseOnly, setDatabaseOnly] = useState(false);
  let [confirmText, setConfirmText] = useState("");
  let [progress, setProgress] = useState<Progress | null>(null);

  let search = async () => {
    let q = query.trim();
    if (!q || searching) return;
    setSearching(true);
    setSearchError(null);
    setAccount(null);
    setDatabaseOnly(false);
    setConfirmText("");
    setProgress(null);
    let res = await findAccountToDelete(q).catch((e) => ({
      ok: false as const,
      error: String(e),
    }));
    setSearching(false);
    if (!res.ok) return setSearchError(res.error);
    setAccount(res.value);
  };

  let confirmWord = account
    ? account.handle ?? account.did ?? account.email ?? ""
    : "";
  let pdsDoneByThem = !!account?.deletionRequest?.completedAt;
  let skipPds = !account?.did || databaseOnly || pdsDoneByThem;
  let running = progress?.state === "pds" || progress?.state === "database";
  let canDelete =
    !!account &&
    account.blockers.length === 0 &&
    (skipPds || account.canDeletePdsRecords) &&
    confirmText.trim() === confirmWord &&
    !running &&
    progress?.state !== "done";

  let runDatabase = async (pds?: PdsDeletionResult) => {
    if (!account) return;
    setProgress({ state: "database", pds });
    let res = await deleteAccountDatabase(account.identityId).catch((e) => ({
      ok: false as const,
      error: String(e),
    }));
    setProgress(
      res.ok
        ? { state: "done", pds, storageErrors: res.value.storageErrors }
        : { state: "database-failed", pds, error: res.error },
    );
  };

  let run = async () => {
    if (!account || !canDelete) return;
    if (skipPds) return runDatabase();
    setProgress({ state: "pds" });
    let res = await deleteAccountPdsRecords(account.identityId).catch((e) => ({
      ok: false as const,
      error: String(e),
    }));
    if (!res.ok) return setProgress({ state: "pds-failed", error: res.error });
    // The database step drops their OAuth session, so stop while a retry can
    // still reach their PDS.
    if (res.value.failed.length > 0)
      return setProgress({ state: "pds-failed", result: res.value });
    await runDatabase(res.value);
  };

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
            disabled={!query.trim() || searching}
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

          {pdsDoneByThem && (
            <div className="text-sm text-secondary">
              They deleted their own PDS records through the link on{" "}
              {new Date(account.deletionRequest!.completedAt!).toLocaleString()}
              , so this only deletes from the database and storage.
            </div>
          )}
          {account.did &&
            !account.canDeletePdsRecords &&
            !pdsDoneByThem &&
            account.blockers.length === 0 && (
              <div className="flex flex-col gap-2 text-sm">
                <div className="text-accent-1">
                  Their login session has expired, so their PDS records
                  can&apos;t be deleted as them. Send them a link to delete them
                  themselves, or delete from the database only.
                </div>
                <DeletionLink
                  account={account}
                  onCreated={(deletionRequest) =>
                    setAccount({ ...account, deletionRequest })
                  }
                />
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
                onClick={run}
              >
                {running ? <DotLoader /> : "Delete account"}
              </ButtonPrimary>
            </div>
          )}

          {progress && (
            <ProgressReport
              progress={progress}
              onContinue={() =>
                progress.state === "pds-failed" && runDatabase(progress.result)
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function DeletionLink(props: {
  account: AccountToDelete;
  onCreated: (r: NonNullable<AccountToDelete["deletionRequest"]>) => void;
}) {
  let [creating, setCreating] = useState(false);
  let [error, setError] = useState<string | null>(null);
  let request = props.account.deletionRequest;
  let open = request && new Date(request.expiresAt) > new Date();
  let url =
    typeof window === "undefined"
      ? "/delete-records"
      : `${window.location.origin}/delete-records`;

  let create = async () => {
    setCreating(true);
    setError(null);
    let res = await createAccountDeletionLink(props.account.identityId).catch(
      (e) => ({ ok: false as const, error: String(e) }),
    );
    setCreating(false);
    if (!res.ok) return setError(res.error);
    props.onCreated(res.value);
  };

  return (
    <div className="flex flex-col gap-2 border border-border-light rounded-md px-3 py-2">
      {open ? (
        <>
          <div className="text-secondary">
            Send them this link. It works only when they log in as{" "}
            {props.account.handle ? `@${props.account.handle}` : "this account"}
            , until {new Date(request!.expiresAt).toLocaleString()}. Once
            they&apos;ve used it, find the account here again to finish.
          </div>
          <div className="flex items-center gap-2">
            <Input
              className="input-with-border grow font-mono text-xs"
              readOnly
              value={url}
              onFocus={(e) => e.target.select()}
            />
            <ButtonSecondary
              compact
              onClick={() => navigator.clipboard.writeText(url)}
            >
              Copy
            </ButtonSecondary>
          </div>
          {request?.result && request.result.failed.length > 0 && (
            <div className="text-accent-1">
              They tried, but {request.result.failed.length} record
              {request.result.failed.length === 1 ? "" : "s"} failed to delete.
            </div>
          )}
        </>
      ) : (
        <ButtonSecondary
          compact
          className="self-start"
          disabled={creating}
          onClick={create}
        >
          {creating ? (
            <DotLoader />
          ) : request ? (
            "Link expired — make a new one"
          ) : (
            "Make a deletion link for them"
          )}
        </ButtonSecondary>
      )}
      {error && <div className="text-accent-1">{error}</div>}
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

function ProgressReport(props: { progress: Progress; onContinue: () => void }) {
  let p = props.progress;
  let pds = "result" in p ? p.result : "pds" in p ? p.pds : undefined;
  return (
    <div className="flex flex-col gap-2 text-sm">
      {p.state === "pds" && (
        <div className="text-tertiary">Deleting PDS records…</div>
      )}
      {pds && <PdsSummary result={pds} />}
      {p.state === "pds-failed" && (
        <div className="flex flex-col gap-2">
          <div className="text-accent-1">
            {p.error ??
              "Some PDS records couldn't be deleted. Nothing has been removed from the database yet, so you can retry."}
          </div>
          {p.result && (
            <ButtonSecondary className="self-start" onClick={props.onContinue}>
              Delete from the database anyway
            </ButtonSecondary>
          )}
        </div>
      )}
      {p.state === "database" && (
        <div className="text-tertiary">Deleting from the database…</div>
      )}
      {p.state === "database-failed" && (
        <div className="text-accent-1">
          Database deletion failed and was rolled back: {p.error}
        </div>
      )}
      {p.state === "done" && (
        <div className="flex flex-col gap-1">
          <div className="font-bold text-primary">Account deleted.</div>
          {p.storageErrors.map((e) => (
            <div key={e} className="text-accent-1 text-xs">
              Storage cleanup: {e}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PdsSummary(props: { result: PdsDeletionResult }) {
  let entries = Object.entries(props.result.deleted);
  return (
    <div className="flex flex-col gap-1">
      <div className="text-secondary">
        {entries.length === 0
          ? "No PDS records to delete."
          : "Deleted from their PDS:"}
      </div>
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
