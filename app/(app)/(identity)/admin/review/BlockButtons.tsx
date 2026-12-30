"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ButtonPrimary, ButtonSecondary } from "components/Buttons";
import { DotLoader } from "components/utils/DotLoader";
import { useToaster } from "components/Toast";
import {
  blockAccount,
  blockSite,
  clearAccount,
  unblockAccount,
  unclearAccount,
} from "actions/admin/reviewBlock";

function useBlockAction() {
  let toaster = useToaster();
  let [busy, setBusy] = useState(false);
  let run = async (
    action: () => ReturnType<typeof blockAccount>,
    done: (count: number) => string,
  ) => {
    if (busy) return false;
    setBusy(true);
    let res = await action();
    setBusy(false);
    if (!res.ok) {
      toaster({ type: "error", content: res.error });
      return false;
    }
    toaster({ type: "success", content: done(res.value) });
    return true;
  };
  return { busy, run };
}

export function BlockSiteButton(props: { domain: string; accounts: number }) {
  let { busy, run } = useBlockAction();
  let router = useRouter();
  let [confirming, setConfirming] = useState(false);
  let count = `${props.accounts} account${props.accounts === 1 ? "" : "s"}`;
  if (!confirming)
    return (
      <ButtonSecondary compact onClick={() => setConfirming(true)}>
        Block {count}…
      </ButtonSecondary>
    );
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="text-sm text-secondary text-right leading-snug">
        Take down {count} devoted to {props.domain}? Their pages will 404 and
        they won't be able to publish.
      </div>
      {/* Cancel sits where the first button was, so a double click on it
          can't confirm. */}
      <div className="flex gap-2">
        <ButtonPrimary
          compact
          disabled={busy}
          onClick={async () => {
            let ok = await run(
              () => blockSite({ domain: props.domain }),
              (n) =>
                `Blocked ${n} account${n === 1 ? "" : "s"} devoted to ${props.domain}`,
            );
            if (!ok) return;
            setConfirming(false);
            router.refresh();
          }}
        >
          {busy ? <DotLoader /> : `Yes, block ${count}`}
        </ButtonPrimary>
        <ButtonSecondary
          compact
          disabled={busy}
          onClick={() => setConfirming(false)}
        >
          Cancel
        </ButtonSecondary>
      </div>
    </div>
  );
}

// The result stays in the row instead of refreshing the list, so the account
// being worked on doesn't vanish and a wrong call can be undone in place.
export function AccountActions(props: {
  did: string;
  name: string;
  blocked: boolean;
  cleared: boolean;
}) {
  let { busy, run } = useBlockAction();
  let [state, setState] = useState<"blocked" | "cleared" | "open">(
    props.blocked ? "blocked" : props.cleared ? "cleared" : "open",
  );
  let act = async (
    e: React.MouseEvent<HTMLElement>,
    action: () => ReturnType<typeof blockAccount>,
    done: string,
    next: typeof state,
  ) => {
    // The button is disabled and then replaced, either of which drops
    // keyboard focus; parking it on the card keeps j/k stepping from here.
    e.currentTarget
      .closest<HTMLElement>("[data-review-account]")
      ?.focus({ preventScroll: true });
    if (await run(action, () => done)) setState(next);
  };
  if (state === "blocked")
    return (
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-sm font-bold">Blocked</span>
        <ButtonSecondary
          compact
          data-review-action
          disabled={busy}
          onClick={(e) =>
            act(
              e,
              () => unblockAccount({ did: props.did }),
              `Unblocked ${props.name}`,
              "cleared",
            )
          }
        >
          {busy ? <DotLoader /> : "Unblock"}
        </ButtonSecondary>
      </div>
    );
  if (state === "cleared")
    return (
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-sm font-bold">Not spam</span>
        <ButtonSecondary
          compact
          data-review-clear
          disabled={busy}
          onClick={(e) =>
            act(
              e,
              () => unclearAccount({ did: props.did }),
              `${props.name} is back in the queue`,
              "open",
            )
          }
        >
          {busy ? <DotLoader /> : "Undo"}
        </ButtonSecondary>
      </div>
    );
  return (
    <div className="flex items-center gap-2 shrink-0">
      <ButtonSecondary
        compact
        data-review-clear
        disabled={busy}
        onClick={(e) =>
          act(
            e,
            () => clearAccount({ did: props.did }),
            `Marked ${props.name} not spam`,
            "cleared",
          )
        }
      >
        {busy ? <DotLoader /> : "Not spam"}
      </ButtonSecondary>
      <ButtonPrimary
        compact
        data-review-action
        disabled={busy}
        onClick={(e) =>
          act(
            e,
            () => blockAccount({ did: props.did }),
            `Blocked ${props.name}`,
            "blocked",
          )
        }
      >
        {busy ? <DotLoader /> : "Block account"}
      </ButtonPrimary>
    </div>
  );
}
