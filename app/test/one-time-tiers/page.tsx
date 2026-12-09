"use client";
import { useEffect, useState, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { ToggleGroup } from "components/ToggleGroup";
import { ButtonPrimary, ButtonSecondary } from "components/Buttons";
import { PublicationThemeProvider } from "components/ThemeManager/PublicationThemeProvider";
import {
  TierGrid,
  type Cadence,
  type MembershipPlan,
} from "components/Memberships/TierGrid";
import {
  ChangePreviewLine,
  type ChangePreviewState,
} from "components/Memberships/changePreview";
import { TierChangeConfirm } from "components/Memberships/TierChangeConfirm";
import {
  MembershipActions,
  membershipPrice,
} from "components/Memberships/ChangePlanModal";
import { AudienceChecklist } from "components/Memberships/AudienceChecklist";
import { TierEditorModal } from "app/(app)/(identity)/lish/[did]/[publication]/dashboard/settings/MemberTierSettings";
import {
  fromPriceLabel,
  type GatePolicy,
  type PaidTier,
  type ResolvedPublicationMembership,
} from "src/membership";
import type { MyMembership } from "actions/memberships";
import {
  FOUNDER,
  LIFETIME,
  PATRON,
  PUB,
  SUBSCRIBER,
  SUPPORTER,
  TIER_SETS,
  TIER_SET_OPTIONS,
  myMembership,
  settingsTier,
  type TierSet,
} from "./fixtures";

// Review + sign-off harness for one-time membership tiers. Each step lists what
// changed and how to check it; steps with a live preview render the real
// components against mock data. Sign-offs persist in localStorage.

const STORAGE_KEY = "review:one-time-tiers:v1";

const MEMBERSHIPS: Record<string, ResolvedPublicationMembership | null> = {
  none: null,
  free: { kind: "free" },
  recurring: { kind: "paid", tierId: "supporter" },
  one_time: { kind: "paid", tierId: "lifetime" },
};

const preview = (
  switchKind: "to_one_time" | "to_recurring" | "one_time_to_one_time",
  cents: number,
): ChangePreviewState => ({
  status: "ready",
  preview: {
    immediate: true,
    switchKind,
    totalCents: cents,
    amountDueCents: cents,
    currency: "usd",
    effectiveDate: null,
  },
});

type Status = "untested" | "pass" | "fail";
type Signoff = { status: Status; notes: string };

type Step = {
  id: string;
  section: string;
  title: string;
  changed: ReactNode;
  verify: ReactNode[];
  files: string[];
  preview?: () => ReactNode;
};

function Code(props: { children: ReactNode }) {
  return (
    <code className="text-sm bg-border-light rounded px-1">
      {props.children}
    </code>
  );
}

function TierEditorPreview() {
  let [variant, setVariant] = useState<
    "new" | "recurring_locked" | "one_time_members" | "one_time_empty"
  >("new");
  let [open, setOpen] = useState(false);
  let tier =
    variant === "new"
      ? null
      : variant === "recurring_locked"
        ? settingsTier(SUPPORTER, 3)
        : variant === "one_time_members"
          ? settingsTier(LIFETIME, 2)
          : settingsTier(LIFETIME, 0);
  return (
    <div className="flex flex-col gap-2 items-start">
      <ToggleGroup
        value={variant}
        onChange={setVariant}
        options={[
          { value: "new", label: "New tier" },
          { value: "recurring_locked", label: "Subscription · 3 members" },
          { value: "one_time_members", label: "One-time · 2 members" },
          { value: "one_time_empty", label: "One-time · no members" },
        ]}
      />
      <ButtonSecondary compact onClick={() => setOpen(true)}>
        Open tier editor
      </ButtonSecondary>
      <p className="text-tertiary text-sm">
        Save calls the real server action and will fail here (no publication) —
        that's expected; check layout and validation only.
      </p>
      {open && (
        <TierEditorModal
          key={variant}
          publicationUri={PUB}
          tier={tier}
          onClose={() => setOpen(false)}
          onSaved={async () => setOpen(false)}
        />
      )}
    </div>
  );
}

function TierGridPreview() {
  let [set, setSet] = useState<TierSet>("both");
  let [member, setMember] = useState<keyof typeof MEMBERSHIPS>("none");
  let [cadence, setCadence] = useState<Cadence>("month");
  let [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3 items-center">
        <ToggleGroup value={set} onChange={setSet} options={TIER_SET_OPTIONS} />
        <ToggleGroup
          value={member}
          onChange={setMember}
          options={[
            { value: "none", label: "Not a member" },
            { value: "free", label: "Free" },
            { value: "recurring", label: "On Supporter" },
            { value: "one_time", label: "Bought Lifetime" },
          ]}
        />
      </div>
      <div className="bg-bg-page rounded-lg p-4 border border-border-light">
        <TierGrid
          tiers={TIER_SETS[set]}
          cadence={cadence}
          onCadenceChange={setCadence}
          busyPlan={null}
          currentMembership={MEMBERSHIPS[member]}
          onSelectPlan={(plan: MembershipPlan) =>
            setPicked(
              plan.kind === "subscriber"
                ? "free plan"
                : `${plan.tier.name} (${plan.tier.billing})`,
            )
          }
        />
      </div>
      {picked && <p className="text-tertiary text-sm">Clicked: {picked}</p>}
    </div>
  );
}

function SwitchCopyPreview() {
  return (
    <div className="flex flex-col gap-3">
      {(
        [
          ["Supporter ($5/mo) → Lifetime", preview("to_one_time", 10000)],
          ["Lifetime → Supporter ($5/mo)", preview("to_recurring", 500)],
          ["Lifetime → Founder", preview("one_time_to_one_time", 25000)],
        ] as const
      ).map(([label, state]) => (
        <div key={label} className="opaque-container px-3 py-2">
          <div className="font-bold text-sm">{label}</div>
          <ChangePreviewLine state={state} className="text-tertiary text-sm" />
        </div>
      ))}
      <div className="opaque-container px-3 py-3">
        <div className="font-bold text-sm pb-2">
          Lifetime → Free (confirm screen)
        </div>
        <TierChangeConfirm
          membership={{
            id: "m1",
            tierId: "lifetime",
            cadence: "once",
            currentPeriodEnd: null,
          }}
          tiers={TIER_SETS.both}
          newPlan={{ kind: "subscriber", tier: SUBSCRIBER }}
          cadence="month"
          currentBilling="one_time"
          busy={false}
          onConfirm={() => {}}
          onClose={() => {}}
        />
      </div>
    </div>
  );
}

function ManagementPreview() {
  const rows: [string, MyMembership][] = [
    ["Subscription", myMembership({})],
    ["Subscription, cancelling", myMembership({ cancelAtPeriodEnd: true })],
    [
      "One-time",
      myMembership({
        tierId: "lifetime",
        tierName: "Lifetime",
        billing: "one_time",
        priceCents: 10000,
        annualPriceCents: null,
        cadence: "once",
        currentPeriodEnd: null,
      }),
    ],
  ];
  return (
    <div className="flex flex-col gap-2">
      {rows.map(([label, m]) => (
        <div
          key={label}
          className="opaque-container px-3 py-2 flex items-center justify-between gap-3"
        >
          <div>
            <div className="font-bold text-sm">{label}</div>
            <div className="text-secondary text-sm">
              {m.tierName} · {membershipPrice(m)}
              {m.cadence === "once" ? " · Lifetime access" : ""}
            </div>
          </div>
          <div className="flex gap-2">
            <MembershipActions
              membership={m}
              onChangePlan={() => {}}
              onResume={() => {}}
              onCancel={() => {}}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function UpsellPreview() {
  const cases: [string, PaidTier[]][] = [
    ["Subscriptions only", [SUPPORTER, PATRON]],
    ["One-time only", [LIFETIME, FOUNDER]],
    ["Both", [SUPPORTER, PATRON, LIFETIME, FOUNDER]],
  ];
  return (
    <table className="text-sm">
      <thead>
        <tr className="text-left text-tertiary">
          <th className="pr-6">Unlocking tiers</th>
          <th className="pr-6">Paywall</th>
          <th>Email upsell</th>
        </tr>
      </thead>
      <tbody>
        {cases.map(([label, tiers]) => {
          const from = fromPriceLabel(tiers);
          return (
            <tr key={label}>
              <td className="pr-6 py-1">{label}</td>
              <td className="pr-6 py-1">Memberships start at {from}</td>
              <td className="py-1">
                …become a member of Test Publication starting at {from}.
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function AudiencePreview() {
  let [value, setValue] = useState<GatePolicy>({ audience: "paid" });
  return (
    <div className="max-w-sm opaque-container p-3">
      <AudienceChecklist
        tiers={[SUPPORTER, PATRON, LIFETIME, FOUNDER]}
        value={value}
        onChange={setValue}
      />
    </div>
  );
}

const STEPS: Step[] = [
  {
    id: "migration",
    section: "Data",
    title: "Migration: rename + billing + invoice id",
    files: [
      "supabase/migrations/20261123000000_one_time_membership_tiers.sql",
      "supabase/database.types.ts",
      "drizzle/schema.ts",
    ],
    changed: (
      <>
        <Code>monthly_price_cents</Code> → <Code>price_cents</Code>,{" "}
        <Code>stripe_price_monthly_id</Code> → <Code>stripe_price_id</Code> (and
        their CHECK constraints); new <Code>tiers.billing</Code> (
        <Code>recurring</Code> | <Code>one_time</Code>) with a check that
        one-time tiers have no annual price; new{" "}
        <Code>memberships.stripe_invoice_id</Code> (unique).
      </>
    ),
    verify: [
      <>
        Apply to a DB that has the membership tables (local is behind prod — see
        the schema-drift notes) and confirm existing tiers read back with{" "}
        <Code>billing = 'recurring'</Code> and unchanged prices.
      </>,
      <>
        Inserting a <Code>one_time</Code> tier with an{" "}
        <Code>annual_price_cents</Code> is rejected.
      </>,
      <>
        Deploy plan: migration and app ship together; expect a few minutes of
        errors on tier-reading paths while one lands before the other (agreed).
      </>,
    ],
  },
  {
    id: "stripe-charge",
    section: "Data",
    title: "One-time charge = one-off invoice on the connected account",
    files: ["stripe/oneTime.ts"],
    changed: (
      <>
        <Code>chargeOneTimeInvoice</Code> creates an invoice (5%{" "}
        <Code>application_fee_amount</Code>, metadata{" "}
        <Code>kind: publication_one_time</Code>), adds the one-time Price,
        finalizes, and pays off-session. A decline or 3DS leaves it open with a
        hosted invoice URL.
      </>
    ),
    verify: [
      <>
        Already run in Stripe test mode on <Code>acct_1TlXVu…</Code>:{" "}
        <Code>pm_card_visa</Code> → paid, $2.50 fee collected;{" "}
        <Code>pm_card_authenticationRequired</Code> and{" "}
        <Code>pm_card_chargeCustomerFail</Code> → open with hosted URL;
        replaying the same idempotency key returned the same invoice with one
        line item. Re-run <Code>scratch/one-time-invoice.mts</Code> if you want
        to see it.
      </>,
    ],
  },
  {
    id: "editor-toggle",
    section: "Publisher",
    title: "Tier editor: Subscription / One-time toggle",
    files: [
      "app/(app)/(identity)/lish/[did]/[publication]/dashboard/settings/MemberTierSettings.tsx",
      "actions/publications/membershipSettings.ts",
    ],
    changed: (
      <>
        A light toggle replaces the bare price row. Subscription shows Monthly (
        <Code>/mo</Code>) and Annual (<Code>/yr</Code>) inputs (annual still
        auto-fills at 10× until edited); One-time shows a single Price input.
      </>
    ),
    verify: [
      "New tier: toggle switches the inputs; one-time saves without an annual price.",
      "Validation toasts say “monthly price” for subscriptions and just “price” for one-time.",
      "In Stripe, a one-time tier gets a Price with no recurring interval.",
    ],
    preview: () => <TierEditorPreview />,
  },
  {
    id: "editor-fees",
    section: "Publisher",
    title: "Fee help text + processing-fees popover",
    files: [
      "app/(app)/(identity)/lish/[did]/[publication]/dashboard/settings/MemberTierSettings.tsx",
    ],
    changed: (
      <>
        Under the toggle: “Leaflet takes a 5% platform fee, plus processing
        fees.” — “processing fees” opens a popover: “We use Stripe as our
        payment processing service, which takes a fee starting at 2.9% + 30¢ on
        every transaction.”
      </>
    ),
    verify: [
      "Popover opens inside the modal, is readable, and closes with Escape / outside click without closing the modal.",
      "Copy matches what you want to ship (5% is taken from the full charge, not after Stripe's fee).",
    ],
    preview: () => <TierEditorPreview />,
  },
  {
    id: "editor-lock",
    section: "Publisher",
    title: "Locks when a tier has members",
    files: [
      "app/(app)/(identity)/lish/[did]/[publication]/dashboard/settings/MemberTierSettings.tsx",
      "actions/publications/membershipSettings.ts",
    ],
    changed: (
      <>
        Any tier with members swaps the toggle for a light-container message
        with a contact link. Subscription tiers also lock their price inputs;
        one-time tiers keep the price editable (members already paid). The
        server enforces the same rule (<Code>tier_has_members</Code>).
      </>
    ),
    verify: [
      "“Subscription · 3 members”: message says price and billing can't change; inputs disabled.",
      "“One-time · 2 members”: message says it can't switch to a subscription; price input still editable.",
      "Repricing a one-time tier with members in the real dashboard succeeds, creates a new Stripe Price and archives the old one.",
    ],
    preview: () => <TierEditorPreview />,
  },
  {
    id: "settings-list",
    section: "Publisher",
    title: "Dashboard tier list",
    files: [
      "app/(app)/(identity)/lish/[did]/[publication]/dashboard/settings/MemberTierSettings.tsx",
    ],
    changed: (
      <>
        Rows show “$100” for one-time tiers; subscriptions keep “$5/mo”
        + “$50/yr”. Subscriptions list first, then one-time, each cheapest
        first.
      </>
    ),
    verify: ["Check in a real publication's Settings → Membership Tiers."],
  },
  {
    id: "grid-layout",
    section: "Reader join",
    title: "Join grid layout",
    files: ["components/Memberships/TierGrid.tsx"],
    changed: (
      <>
        Both types: Free + subscriptions on top, a divider, then one-time tiers.
        One-time only: one row, no Monthly/Annual toggle. Buttons read “Join for
        $100”; a bought one-time tier shows “Purchased”; moving between
        billing types says “Switch for …”.
      </>
    ),
    verify: [
      "Toggle shows only when a subscription tier has an annual price, and changing it doesn't move one-time prices.",
      "Bought Lifetime → subscription tiers say “Switch for”, Founder says “Upgrade for”.",
      "Layout holds on mobile width (cards stack; divider still reads as a separator).",
    ],
    preview: () => <TierGridPreview />,
  },
  {
    id: "join-e2e",
    section: "Reader join",
    title: "Buy a one-time tier (saved card)",
    files: ["actions/publications/joinMembership.ts", "stripe/oneTime.ts"],
    changed: (
      <>
        <Code>subscribeToTier</Code> branches on <Code>tier.billing</Code>:
        charges the invoice and, when paid, writes an active row (
        <Code>cadence = once</Code>, no period end,{" "}
        <Code>stripe_invoice_id</Code>
        ), notifies the owner, mirrors subscriber records, tracks{" "}
        <Code>join_membership</Code> with <Code>cadence: once</Code>.
      </>
    ),
    verify: [
      "Join with card 4242…: success screen, Purchased badge, gated post unlocks.",
      "Owner gets one new-member notification (and only one after the webhook also arrives).",
      "Stripe: paid invoice on the connected account, 5% application fee, no subscription.",
    ],
  },
  {
    id: "join-3ds",
    section: "Reader join",
    title: "One-time join needing authentication",
    files: [
      "actions/publications/joinMembership.ts",
      "app/api/webhooks/stripe/connect/route.ts",
      "app/api/webhooks/stripe/connect/handlers.ts",
    ],
    changed: (
      <>
        Open invoice → row saved as <Code>incomplete</Code> and the reader goes
        to Stripe's hosted invoice page. <Code>invoice.payment_succeeded</Code>{" "}
        with the one-time kind now routes to{" "}
        <Code>handleOneTimeInvoicePaid</Code>, which activates the row. A retry
        voids the abandoned open invoice first.
      </>
    ),
    verify: [
      "Card 4000 0027 6000 3184 → hosted page → authenticate → row active, access unlocked (forward webhooks with `stripe listen --forward-connect-to …/api/webhooks/stripe/connect`).",
      "Abandon the hosted page, join again: the first invoice is voided in Stripe.",
      "No Stripe dashboard change needed: invoice.payment_succeeded is already subscribed on the connect endpoint.",
    ],
  },
  {
    id: "switch-copy",
    section: "Switching",
    title: "Switch confirmation copy",
    files: [
      "components/Memberships/changePreview.tsx",
      "components/Memberships/TierChangeConfirm.tsx",
      "actions/memberships.ts",
    ],
    changed: (
      <>
        Any switch involving a one-time tier skips the proration preview and
        states the full charge and that nothing is credited. Leaving a one-time
        tier for Free ends it immediately.
      </>
    ),
    verify: ["Wording reads right for each case below."],
    preview: () => <SwitchCopyPreview />,
  },
  {
    id: "switch-to-one-time",
    section: "Switching",
    title: "Subscription → one-time",
    files: ["actions/memberships.ts", "stripe/oneTime.ts"],
    changed: (
      <>
        Charges the one-time invoice (metadata <Code>replaces</Code> = the
        subscription). Once paid: releases any downgrade schedule, cancels the
        subscription immediately with <Code>prorate: false</Code>, then moves
        the row to the one-time plan. Unpaid → hosted page, reader stays on
        their subscription until the webhook completes it.
      </>
    ),
    verify: [
      "Row: cadence once, stripe_subscription_id null, period end null, still active.",
      "Stripe: subscription canceled now, no proration credit/invoice.",
      "The subscription.deleted webhook doesn't knock the row inactive.",
      "With a pending downgrade scheduled first, the switch still works.",
    ],
  },
  {
    id: "switch-to-recurring",
    section: "Switching",
    title: "One-time → subscription",
    files: [
      "actions/memberships.ts",
      "app/api/webhooks/stripe/connect/handlers.ts",
    ],
    changed: (
      <>
        Creates the subscription with metadata <Code>replaces</Code> = the
        one-time invoice. Active → row now tracks the subscription. Needs 3DS →
        hosted page; when the subscription goes live the webhook's
        reconciliation hands the row over (new <Code>switchFromOneTime</Code>{" "}
        branch).
      </>
    ),
    verify: [
      "Saved card: row becomes a normal monthly membership with a period end.",
      "3DS card: reader keeps lifetime access until they authenticate, then the row switches.",
    ],
  },
  {
    id: "switch-one-to-one",
    section: "Switching",
    title: "One-time → another one-time, and → Free",
    files: ["actions/memberships.ts"],
    changed: (
      <>
        One-time → one-time charges the new tier in full and moves the row.
        One-time → Free sets the row <Code>canceled</Code> immediately (no
        period to run out), then subscribes them free.
      </>
    ),
    verify: [
      "Lifetime → Founder: charged $250, row tier updated, still active.",
      "Lifetime → Free: access gone right away, success copy says the membership ended.",
    ],
  },
  {
    id: "manage",
    section: "Managing",
    title: "Billing tab, join modal status, subscribe manager",
    files: [
      "components/Memberships/ChangePlanModal.tsx",
      "app/(app)/(identity)/(home-pages)/(writer)/settings/BillingTab.tsx",
      "components/Memberships/JoinMembershipFlow.tsx",
      "components/Subscribe/ManageSubscribe.tsx",
    ],
    changed: (
      <>
        One-time memberships show “$100 · Lifetime access” and only a
        Change button — no Cancel/Resume (leaving goes through Change → Free).
      </>
    ),
    verify: [
      "Settings → Billing, the paywall's join modal, and the subscribe manager all show it the same way.",
    ],
    preview: () => <ManagementPreview />,
  },
  {
    id: "upsell",
    section: "Upsells",
    title: "Paywall and newsletter upsell prices",
    files: [
      "app/(app)/(published)/lish/[did]/[publication]/[rkey]/MembersOnlyPaywall.tsx",
      "src/emailPosts/broadcast.ts",
      "emails/post.tsx",
    ],
    changed: (
      <>
        “starting at $5/month” became <Code>fromPriceLabel</Code>: the cheapest
        unlocking price per billing type, e.g. “$5/mo or $100”.
      </>
    ),
    verify: [
      "Gated post as a non-member shows the new line.",
      "Send a test newsletter of a gated post to a non-member: upsell matches.",
    ],
    preview: () => <UpsellPreview />,
  },
  {
    id: "audience",
    section: "Upsells",
    title: "Editor audience checklist",
    files: [
      "components/Memberships/AudienceChecklist.tsx",
      "components/Blocks/AudienceOptions.tsx",
      "components/Blocks/MembersOnlyDelimiterBlock.tsx",
    ],
    changed: (
      <>
        Tier prices read “$100” for one-time tiers; subscriptions list
        first. Gating itself is unchanged (tier ids).
      </>
    ),
    verify: [
      "Paywall block → pick only Lifetime → a Lifetime buyer unlocks, a Supporter doesn't.",
    ],
    preview: () => <AudiencePreview />,
  },
  {
    id: "edges",
    section: "Edge cases",
    title: "Webhook replays, stale invoices, teardown",
    files: [
      "stripe/oneTime.ts",
      "src/mergeIdentity.ts",
      "src/membership.server.ts",
    ],
    changed: (
      <>
        <Code>applyPaidOneTimeInvoice</Code> is idempotent and won't let a stray
        paid invoice overwrite a different live membership (logs “needs manual
        refund”). Deleting a publication cascades one-time rows like
        subscriptions (nothing to cancel). Identity-merge logs name the invoice
        for dropped one-time rows.
      </>
    ),
    verify: [
      "Resend the invoice.payment_succeeded event from Stripe: no second notification, row unchanged.",
      "Refunds: same as subscriptions today — no automatic access change.",
    ],
  },
];

export default function OneTimeTiersReviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  let [signoffs, setSignoffs] = useState<Record<string, Signoff>>({});
  let [loaded, setLoaded] = useState(false);
  let [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      setSignoffs(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"));
    } catch {}
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded) localStorage.setItem(STORAGE_KEY, JSON.stringify(signoffs));
  }, [signoffs, loaded]);

  const get = (id: string): Signoff =>
    signoffs[id] ?? { status: "untested", notes: "" };
  const set = (id: string, patch: Partial<Signoff>) =>
    setSignoffs((s) => ({ ...s, [id]: { ...get(id), ...patch } }));

  const passed = STEPS.filter((s) => get(s.id).status === "pass").length;
  const failed = STEPS.filter((s) => get(s.id).status === "fail").length;

  const exportMarkdown = async () => {
    const lines = [
      `# One-time tiers review — ${passed}/${STEPS.length} passed, ${failed} failed`,
      "",
      ...STEPS.map((s) => {
        const o = get(s.id);
        const mark = o.status === "pass" ? "x" : " ";
        const tag = o.status === "fail" ? " **FAIL**" : "";
        return `- [${mark}] ${s.section}: ${s.title}${tag}${o.notes ? `\n  - ${o.notes.replace(/\n/g, "\n  - ")}` : ""}`;
      }),
    ];
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  let sections = [...new Set(STEPS.map((s) => s.section))];

  return (
    <PublicationThemeProvider pub_creator="did:plc:example">
      <div className="min-h-screen bg-bg-leaflet">
        <div className="max-w-4xl mx-auto px-4 py-8 flex flex-col gap-6">
          <header className="flex flex-col gap-2">
            <h1>One-time membership tiers — review</h1>
            <p className="text-secondary leading-snug">
              Step through each change, use the live previews where there are
              any, and mark it. To click through the screens in order, use the{" "}
              <a href="/test/one-time-tiers/flows">flow stepper</a>. Sign-offs
              are saved in this browser. Steps without a preview need a real
              publication with a connected Stripe test account and the migration
              applied.
            </p>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="accent-container px-2 py-0.5 font-bold">
                {passed}/{STEPS.length} passed
              </div>
              {failed > 0 && (
                <div className="px-2 py-0.5 font-bold text-white bg-red-500 rounded">
                  {failed} failed
                </div>
              )}
              <ButtonSecondary compact onClick={exportMarkdown}>
                {copied ? "Copied!" : "Copy results as Markdown"}
              </ButtonSecondary>
              <ButtonSecondary
                compact
                onClick={() => {
                  if (confirm("Clear all sign-offs?")) setSignoffs({});
                }}
              >
                Reset
              </ButtonSecondary>
            </div>
            <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm pt-2">
              {STEPS.map((s, i) => {
                const st = get(s.id).status;
                return (
                  <a key={s.id} href={`#${s.id}`} className="no-underline!">
                    <span
                      className={
                        st === "pass"
                          ? "text-accent-contrast"
                          : st === "fail"
                            ? "text-red-500"
                            : "text-tertiary"
                      }
                    >
                      {st === "pass" ? "✓" : st === "fail" ? "✗" : "○"}
                    </span>{" "}
                    {i + 1}. {s.title}
                  </a>
                );
              })}
            </nav>
          </header>

          {sections.map((section) => (
            <section key={section} className="flex flex-col gap-4">
              <h2 className="text-tertiary uppercase text-sm tracking-wide">
                {section}
              </h2>
              {STEPS.filter((s) => s.section === section).map((step) => {
                const o = get(step.id);
                const index = STEPS.indexOf(step) + 1;
                return (
                  <article
                    key={step.id}
                    id={step.id}
                    className={`opaque-container rounded-lg! p-4 flex flex-col gap-3 scroll-mt-4 border-2 ${
                      o.status === "pass"
                        ? "border-accent-contrast!"
                        : o.status === "fail"
                          ? "border-red-500!"
                          : "border-transparent"
                    }`}
                  >
                    <h3 className="text-primary">
                      {index}. {step.title}
                    </h3>
                    <div className="text-secondary leading-snug">
                      {step.changed}
                    </div>
                    <div>
                      <div className="font-bold text-sm text-secondary">
                        Verify
                      </div>
                      <ul className="list-disc pl-5 text-secondary leading-snug">
                        {step.verify.map((v, i) => (
                          <li key={i}>{v}</li>
                        ))}
                      </ul>
                    </div>
                    {step.preview && (
                      <div className="flex flex-col gap-2">
                        <div className="font-bold text-sm text-secondary">
                          Live preview
                        </div>
                        {step.preview()}
                      </div>
                    )}
                    <details className="text-sm text-tertiary">
                      <summary className="cursor-pointer">
                        Files ({step.files.length})
                      </summary>
                      <ul className="pl-4">
                        {step.files.map((f) => (
                          <li key={f}>
                            <Code>{f}</Code>
                          </li>
                        ))}
                      </ul>
                    </details>
                    <div className="flex flex-col gap-2 border-t border-border-light pt-3">
                      <div className="flex gap-2 items-center">
                        <ToggleGroup
                          value={o.status}
                          onChange={(status) => set(step.id, { status })}
                          options={[
                            { value: "untested", label: "Untested" },
                            { value: "pass", label: "Pass" },
                            { value: "fail", label: "Fail" },
                          ]}
                        />
                      </div>
                      <textarea
                        className="input-with-border text-sm min-h-12"
                        placeholder="Notes (what you saw, what to fix)…"
                        value={o.notes}
                        onChange={(e) =>
                          set(step.id, { notes: e.currentTarget.value })
                        }
                      />
                    </div>
                  </article>
                );
              })}
            </section>
          ))}
          <div className="flex justify-end">
            <ButtonPrimary onClick={exportMarkdown}>
              {copied ? "Copied!" : "Copy results as Markdown"}
            </ButtonPrimary>
          </div>
        </div>
      </div>
    </PublicationThemeProvider>
  );
}
