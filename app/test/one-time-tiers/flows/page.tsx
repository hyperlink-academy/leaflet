"use client";
import { useEffect, useState, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { SWRConfig, unstable_serialize } from "swr";
import { IdentityContext, type Identity } from "components/IdentityProvider";
import { ToggleGroup } from "components/ToggleGroup";
import { ButtonPrimary, ButtonSecondary } from "components/Buttons";
import { DotLoader } from "components/utils/DotLoader";
import { useToaster } from "components/Toast";
import { PublicationThemeProvider } from "components/ThemeManager/PublicationThemeProvider";
import {
  TierGrid,
  effectiveCadence,
  tierPriceCents,
  tierPriceLabel,
  type Cadence,
  type MembershipPlan,
} from "components/Memberships/TierGrid";
import { TierChangeConfirm } from "components/Memberships/TierChangeConfirm";
import type { ChangePreviewState } from "components/Memberships/changePreview";
import {
  MembershipUpdated,
  changePlanErrorMessage,
  leftPaidPlanMessage,
  planChangedMessage,
} from "components/Memberships/ChangePlanModal";
import { PaidMembershipStatus } from "components/Memberships/JoinMembershipFlow";
import { AudienceChecklist } from "components/Memberships/AudienceChecklist";
import { EmailSubscribeSuccess } from "components/Subscribe/SubscribeSuccess";
import { ManageSubscription } from "components/Subscribe/ManageSubscribe";
import { useViewerSubscription } from "components/Subscribe/viewerSubscription";
import { useLocalizedDate } from "src/hooks/useLocalizedDate";
import { DocumentProvider } from "contexts/DocumentContext";
import { MembersOnlyPaywall } from "app/(app)/(published)/lish/[did]/[publication]/[rkey]/MembersOnlyPaywall";
import { MembershipRow } from "app/(app)/(identity)/(home-pages)/(writer)/settings/BillingTab";
import {
  MembershipTiers as TierSettings,
  TierEditorModal,
  type Tier as SettingsTier,
} from "app/(app)/(identity)/lish/[did]/[publication]/dashboard/settings/MemberTierSettings";
import { PublicationSWRDataProvider } from "app/(app)/(identity)/lish/[did]/[publication]/dashboard/PublicationSWRProvider";
import {
  fromPriceLabel,
  membershipUnlocksGatedPost,
  type GatePolicy,
  type MembershipTiers,
  type PaidTier,
} from "src/membership";
import type { MyMembership } from "actions/memberships";
import {
  FOUNDER,
  LIFETIME,
  PATRON,
  PERIOD_END,
  PUB,
  PUB_DID,
  PUB_NAME,
  PUB_RKEY,
  PUB_URL,
  SUPPORTER,
  TIER_SETS,
  TIER_SET_OPTIONS,
  membershipOn,
  settingsTier,
  type TierSet,
} from "../fixtures";

// Click-through of every screen one-time tiers add or change. The real
// components render against mock data; the page owns the step state that the
// server actions would normally drive, so nothing here reaches Stripe.

const VIEWER_DID = "did:plc:viewer";
const VIEWER_EMAIL = "reader@example.com";

type Viewer =
  | { kind: "none" }
  | { kind: "free" }
  | { kind: "paid"; membership: MyMembership };

function mockIdentity(viewer: Viewer): Identity {
  const subscribed = viewer.kind !== "none";
  return {
    id: "viewer",
    atp_did: VIEWER_DID,
    email: VIEWER_EMAIL,
    bsky_profiles: { handle: "reader.bsky.social" },
    publication_subscriptions: subscribed ? [{ publication: PUB }] : [],
    publication_email_subscribers: subscribed
      ? [{ publication: PUB, state: "confirmed" }]
      : [],
    publication_memberships:
      viewer.kind === "paid"
        ? [
            {
              publication: PUB,
              tier: viewer.membership.tierId,
              status: viewer.membership.status,
              current_period_end: viewer.membership.currentPeriodEnd,
            },
          ]
        : [],
  } as unknown as Identity;
}

const newCache = () => new Map();

// Mocks the signed-in reader and seeds every SWR key the membership surfaces
// read, with revalidation off so nothing is refetched over the mocks.
function MockViewer(props: {
  viewer: Viewer;
  tiers: MembershipTiers;
  children: ReactNode;
}) {
  const identity = mockIdentity(props.viewer);
  const membership =
    props.viewer.kind === "paid" ? props.viewer.membership : null;
  return (
    <IdentityContext.Provider
      value={{
        identity,
        mutate: (async () => identity) as any,
        identityPending: false,
      }}
    >
      <SWRConfig
        key={JSON.stringify([membership, props.tiers.paid.map((t) => t.id)])}
        value={{
          provider: newCache,
          revalidateOnMount: false,
          revalidateIfStale: false,
          revalidateOnFocus: false,
          revalidateOnReconnect: false,
          fallback: {
            [`my-membership-${PUB}`]: membership,
            [`membership-tiers-${PUB}`]: props.tiers,
            [`standard-site-publication:${PUB}`]: {
              uri: PUB,
              record: {
                name: PUB_NAME,
                description:
                  "A publication for stepping through one-time tiers.",
                url: PUB_URL,
                base_path: "example.leaflet.pub",
                preferences: {},
              },
              author: {
                did: PUB_DID,
                handle: "example.leaflet.pub",
                displayName: "Example",
              },
            },
            [unstable_serialize(["publication_recommendations", PUB])]: [],
            [unstable_serialize(["viewer-owned-publications", VIEWER_DID])]: [],
          },
        }}
      >
        {props.children}
      </SWRConfig>
    </IdentityContext.Provider>
  );
}

function Code(props: { children: ReactNode }) {
  return (
    <code className="text-sm bg-border-light rounded px-1">
      {props.children}
    </code>
  );
}

// Marks a screen (or part of one) that isn't the real UI: Stripe-hosted
// pages and the Payment Element can't render without a live Stripe session.
function StandIn(props: { title: string; children: ReactNode }) {
  return (
    <div className="border-2 border-dashed border-border rounded-lg px-4 py-6 text-center flex flex-col gap-1">
      <div className="text-xs uppercase tracking-wide text-tertiary font-bold">
        Stand-in · not the real UI
      </div>
      <div className="font-bold text-secondary">{props.title}</div>
      <div className="text-tertiary text-sm leading-snug">{props.children}</div>
    </div>
  );
}

function Control(props: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="text-xs uppercase tracking-wide text-tertiary font-bold">
        {props.label}
      </div>
      {props.children}
    </div>
  );
}

type Step = {
  label: string;
  // What the server and Stripe do to produce this screen.
  behind: ReactNode;
  check: ReactNode[];
  stage: ReactNode;
};

function Stepper(props: {
  steps: Step[];
  index: number;
  onIndex: (index: number) => void;
  controls?: ReactNode;
}) {
  const { steps, onIndex } = props;
  const index = Math.min(props.index, steps.length - 1);
  const step = steps[index];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
      )
        return;
      // Leave the arrow keys to an open modal or popover.
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === "ArrowRight")
        onIndex(Math.min(index + 1, steps.length - 1));
      if (e.key === "ArrowLeft") onIndex(Math.max(index - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, steps.length, onIndex]);

  return (
    <div className="flex flex-col gap-4">
      {props.controls && (
        <div className="flex flex-wrap gap-x-6 gap-y-3 items-end">
          {props.controls}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <ButtonSecondary
          compact
          type="button"
          disabled={index === 0}
          onClick={() => onIndex(index - 1)}
        >
          ← Back
        </ButtonSecondary>
        <ol className="flex flex-wrap items-center gap-1 list-none! p-0! m-0!">
          {steps.map((s, i) => (
            <li key={i} className="flex items-center gap-1 m-0! p-0!">
              {i > 0 && <span className="text-tertiary">›</span>}
              <button
                type="button"
                aria-current={i === index ? "step" : undefined}
                onClick={() => onIndex(i)}
                className={`text-sm px-2 py-0.5 rounded-md border ${
                  i === index
                    ? "bg-accent-1 text-accent-2 border-accent-1 font-bold"
                    : "border-border-light text-secondary hover:border-border"
                }`}
              >
                {i + 1}. {s.label}
              </button>
            </li>
          ))}
        </ol>
        <ButtonPrimary
          compact
          type="button"
          disabled={index === steps.length - 1}
          onClick={() => onIndex(index + 1)}
        >
          Next →
        </ButtonPrimary>
      </div>
      <div className="stage rounded-lg border border-border-light bg-[var(--color-bg-light)] p-4 sm:p-6">
        {step.stage}
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="opaque-container p-3 flex flex-col gap-1">
          <div className="font-bold text-sm text-secondary">
            Behind this screen
          </div>
          <div className="text-secondary text-sm leading-snug">
            {step.behind}
          </div>
        </div>
        <div className="opaque-container p-3 flex flex-col gap-1">
          <div className="font-bold text-sm text-secondary">Check</div>
          <ul className="list-disc pl-5 text-secondary text-sm leading-snug">
            {step.check.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function JoinHeader(props: { member: boolean }) {
  return (
    <div className="text-center flex flex-col gap-1 max-w-md mx-auto">
      <h2 className="text-primary leading-snug text-xl">
        {props.member ? "Your membership to" : "Become a member of"} <br />
        {PUB_NAME}
      </h2>
    </div>
  );
}

// The join page / modal as a paid member sees it: status line, then the tier
// grid as a plan switcher.
function MemberView(props: {
  membership: MyMembership;
  tiers: MembershipTiers;
  cadence: Cadence;
  onCadenceChange: (cadence: Cadence) => void;
  onSelectPlan?: (plan: MembershipPlan) => void;
}) {
  return (
    <div className="memberSignUp flex flex-col max-w-3xl mx-auto">
      <JoinHeader member />
      <PaidMembershipStatus
        membership={props.membership}
        onCancel={() => {}}
        onResume={() => {}}
      />
      <TierGrid
        tiers={props.tiers}
        cadence={props.cadence}
        onCadenceChange={props.onCadenceChange}
        busyPlan={null}
        currentMembership={{ kind: "paid", tierId: props.membership.tierId }}
        onSelectPlan={props.onSelectPlan ?? (() => {})}
      />
    </div>
  );
}

function NonMemberView(props: {
  tiers: MembershipTiers;
  free: boolean;
  cadence: Cadence;
  onCadenceChange: (cadence: Cadence) => void;
  gatePolicy?: GatePolicy | null;
  onSelectPlan?: (plan: MembershipPlan) => void;
}) {
  return (
    <div className="memberSignUp flex flex-col max-w-3xl mx-auto">
      <JoinHeader member={false} />
      <p className="text-tertiary text-lg text-center pt-1 pb-4">
        Subscribe as {VIEWER_EMAIL}
      </p>
      <TierGrid
        tiers={props.tiers}
        cadence={props.cadence}
        onCadenceChange={props.onCadenceChange}
        busyPlan={null}
        currentMembership={props.free ? { kind: "free" } : null}
        gatePolicy={props.gatePolicy}
        onSelectPlan={props.onSelectPlan ?? (() => {})}
      />
    </div>
  );
}

function HostedInvoiceStandIn(props: { amount: string; children: ReactNode }) {
  return (
    <div className="max-w-sm mx-auto">
      <StandIn title={`Stripe hosted invoice page · ${props.amount}`}>
        {props.children}
      </StandIn>
    </div>
  );
}

// ───────────────────────── Reader: join ─────────────────────────

type ChargeOutcome = "paid" | "action";

const OUTCOME_OPTIONS: { value: ChargeOutcome; label: string }[] = [
  { value: "paid", label: "Card charges" },
  { value: "action", label: "Needs 3DS / declined" },
];

function JoinFlow() {
  let [tierSet, setTierSet] = useState<TierSet>("both");
  let [outcome, setOutcome] = useState<ChargeOutcome>("paid");
  let [tierId, setTierId] = useState(LIFETIME.id);
  let [cadence, setCadence] = useState<Cadence>("month");
  let [step, setStep] = useState(0);

  const tiers = TIER_SETS[tierSet];
  const tier =
    tiers.paid.find((t) => t.id === tierId) ??
    tiers.paid.find((t) => t.billing === "one_time") ??
    tiers.paid[0];
  const oneTime = tier.billing === "one_time";
  const joinCadence = effectiveCadence(tier, cadence);
  const price = tierPriceLabel(tier, joinCadence);
  const membership = membershipOn(
    tier,
    joinCadence === "year" ? "year" : "month",
  );

  const cardStep = (busy: boolean) => (
    <div className="flex flex-col gap-3 max-w-sm w-full mx-auto">
      <div className="text-center flex flex-col gap-1">
        <h2 className="text-primary leading-snug text-xl">Join {PUB_NAME}</h2>
        <p className="text-secondary">
          {tier.name} · {price}
        </p>
      </div>
      <StandIn title="Stripe Payment Element">
        Saved wallet cards, a new card, or Link. Confirms a SetupIntent in place
        — no redirect.
      </StandIn>
      <ButtonPrimary
        fullWidth
        type="button"
        disabled={busy}
        onClick={() => setStep(2)}
      >
        {busy ? <DotLoader /> : `Join for ${price}`}
      </ButtonPrimary>
    </div>
  );

  const steps: Step[] = [
    {
      label: "Pick a tier",
      behind: (
        <>
          Nothing yet. Tiers come from <Code>getMembershipTiers</Code>, which
          now selects <Code>billing</Code> and <Code>price_cents</Code>.
        </>
      ),
      check: [
        "Both types: Free and subscriptions share the top row, one-time tiers sit below the divider.",
        "One-time only: a single row and no Monthly/Annual toggle.",
        "Switching Monthly/Annual never changes a one-time price.",
        "Click any paid tier to carry it through the rest of the flow.",
      ],
      stage: (
        <NonMemberView
          tiers={tiers}
          free={false}
          cadence={cadence}
          onCadenceChange={setCadence}
          onSelectPlan={(plan) => {
            if (plan.kind !== "paid") return;
            setTierId(plan.tier.id);
            setStep(1);
          }}
        />
      ),
    },
    {
      label: "Payment",
      behind: (
        <>
          <Code>payWithViewer</Code> opens the card step. The cadence passed on
          is <Code>{joinCadence}</Code>
          {oneTime
            ? " — a one-time tier always resolves to once, whatever the toggle says."
            : "."}
        </>
      ),
      check: [
        `Heading and button both read “${price}”.`,
        "A one-time tier never shows /mo or /yr here.",
      ],
      stage: cardStep(false),
    },
    {
      label: "Charging",
      behind: oneTime ? (
        <>
          <Code>subscribeToTier</Code> branches on{" "}
          <Code>tier.billing === "one_time"</Code>:{" "}
          <Code>chargeOneTimeInvoice</Code> creates a one-off invoice on the
          publisher's connected account (5% application fee), finalizes it and
          pays it off-session. An abandoned earlier invoice is voided first.
        </>
      ) : (
        <>
          <Code>subscribeToTier</Code> creates the subscription on the
          publisher's connected account, as before.
        </>
      ),
      check: ["The form keeps its spinner while the charge runs."],
      stage: cardStep(true),
    },
    outcome === "paid"
      ? {
          label: "Joined",
          behind: oneTime ? (
            <>
              Invoice paid inline → <Code>applyPaidOneTimeInvoice</Code> writes
              an active row with <Code>cadence = once</Code>, no period end and
              the <Code>stripe_invoice_id</Code>; notifies the owner; mirrors
              subscriber records. The <Code>invoice.payment_succeeded</Code>{" "}
              webhook then repeats the call and no-ops.
            </>
          ) : (
            <>Subscription active → membership row upserted, owner notified.</>
          ),
          check: [
            "Same success screen as a subscription join.",
            "Owner gets exactly one new-member notification.",
          ],
          stage: (
            <div className="flex justify-center">
              <EmailSubscribeSuccess
                email={VIEWER_EMAIL}
                handle="reader.bsky.social"
                publicationUri={PUB}
              />
            </div>
          ),
        }
      : {
          label: "Stripe page",
          behind: oneTime ? (
            <>
              The invoice stayed open, so the row is saved as{" "}
              <Code>incomplete</Code> with the invoice id and the browser goes
              to <Code>hosted_invoice_url</Code>. Paying there fires{" "}
              <Code>invoice.payment_succeeded</Code> →{" "}
              <Code>handleOneTimeInvoicePaid</Code>, which activates the row.
            </>
          ) : (
            <>
              The subscription is <Code>incomplete</Code>; the browser goes to
              the first invoice's hosted page and the subscription webhook
              activates the row.
            </>
          ),
          check: [
            "Test with card 4000 0027 6000 3184 and webhooks forwarded to /api/webhooks/stripe/connect.",
            "The reader has no access until the webhook lands.",
            "Abandon and join again: the first invoice is voided.",
          ],
          stage: (
            <HostedInvoiceStandIn amount={price}>
              The reader authenticates or fixes their card on Stripe, then comes
              back to the publication on their own.
            </HostedInvoiceStandIn>
          ),
        },
    {
      label: "As a member",
      behind: (
        <>
          <Code>getMyMembershipForPublication</Code> returns{" "}
          <Code>
            billing: {tier.billing}, cadence: {membership.cadence}
          </Code>
          {oneTime ? ", currentPeriodEnd: null" : ""}.
        </>
      ),
      check: oneTime
        ? [
            "Status reads “Lifetime access” with no Cancel button.",
            "The bought tier is badged “Purchased”, not “Subscribed”.",
            "Subscription tiers say “Switch for …”; a pricier one-time tier says “Upgrade for …”.",
          ]
        : [
            "Status reads “Renews <date>” with Cancel membership.",
            "One-time tiers say “Switch for …”.",
          ],
      stage: (
        <MemberView
          membership={membership}
          tiers={tiers}
          cadence={cadence}
          onCadenceChange={setCadence}
        />
      ),
    },
  ];

  return (
    <MockViewer viewer={{ kind: "none" }} tiers={tiers}>
      <Stepper
        steps={steps}
        index={step}
        onIndex={setStep}
        controls={
          <>
            <Control label="Publication offers">
              <ToggleGroup
                value={tierSet}
                onChange={setTierSet}
                options={TIER_SET_OPTIONS}
              />
            </Control>
            <Control label="When the card is charged">
              <ToggleGroup
                value={outcome}
                onChange={setOutcome}
                options={OUTCOME_OPTIONS}
              />
            </Control>
            <Control label="Joining">
              <div className="text-sm text-secondary">
                {tier.name} · {price}
              </div>
            </Control>
          </>
        }
      />
    </MockViewer>
  );
}

// ───────────────────────── Reader: change plan ─────────────────────────

type ChangeOutcome = ChargeOutcome | "no_card";

// What previewMembershipChange returns. Switches that touch a one-time tier
// mirror loadCrossBillingChange exactly (full price, no credit); the
// subscription-to-subscription numbers are made up, since the real ones come
// from a Stripe invoice preview.
function mockPreview(
  m: MyMembership,
  target: PaidTier,
  cadence: Cadence,
): ChangePreviewState {
  const amount = tierPriceCents(target, cadence);
  const base = { currency: "usd", effectiveDate: null };
  if (m.cadence === "once" || target.billing === "one_time")
    return {
      status: "ready",
      preview: {
        ...base,
        immediate: true,
        switchKind:
          target.billing === "recurring"
            ? "to_recurring"
            : m.cadence === "once"
              ? "one_time_to_one_time"
              : "to_one_time",
        totalCents: amount,
        amountDueCents: amount,
      },
    };
  const current =
    (m.cadence === "year" ? m.annualPriceCents : m.priceCents) ?? 0;
  if (amount < current)
    return {
      status: "ready",
      preview: {
        ...base,
        immediate: false,
        totalCents: 0,
        amountDueCents: 0,
        effectiveDate: PERIOD_END,
      },
    };
  const prorated = Math.round((amount - current) / 2);
  return {
    status: "ready",
    preview: {
      ...base,
      immediate: true,
      totalCents: prorated,
      amountDueCents: prorated,
    },
  };
}

function FireToast(props: { content: string }) {
  const toaster = useToaster();
  useEffect(() => {
    toaster({ type: "error", content: props.content });
  }, [props.content]);
  return null;
}

const CHANGE_PRESETS: {
  label: string;
  from: PaidTier;
  to: PaidTier | "free";
}[] = [
  { label: "Subscription → One-time", from: SUPPORTER, to: LIFETIME },
  { label: "One-time → Subscription", from: LIFETIME, to: SUPPORTER },
  { label: "One-time → One-time", from: LIFETIME, to: FOUNDER },
  { label: "One-time → Free", from: LIFETIME, to: "free" },
  { label: "Subscription → Subscription", from: SUPPORTER, to: PATRON },
  { label: "Subscription → Free", from: SUPPORTER, to: "free" },
];

function ChangeFlow() {
  let [fromId, setFromId] = useState(SUPPORTER.id);
  let [toId, setToId] = useState<string>(LIFETIME.id);
  let [outcome, setOutcome] = useState<ChangeOutcome>("paid");
  let [staysSubscribed, setStaysSubscribed] = useState(true);
  let [cadence, setCadence] = useState<Cadence>("month");
  let [step, setStep] = useState(0);
  const periodEnd = useLocalizedDate(PERIOD_END, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const tiers = TIER_SETS.both;
  const from = tiers.paid.find((t) => t.id === fromId)!;
  const m = membershipOn(from);
  const fromOneTime = from.billing === "one_time";
  const target = tiers.paid.find((t) => t.id === toId) ?? null;
  const newPlan: MembershipPlan = target
    ? { kind: "paid", tier: target }
    : { kind: "subscriber", tier: tiers.subscriber };
  const targetCadence = target ? effectiveCadence(target, cadence) : "month";
  const preview = target ? mockPreview(m, target, targetCadence) : null;
  const ready = preview?.status === "ready" ? preview.preview : null;
  const crossBilling = !!ready?.switchKind;
  const targetLabel = target
    ? `${target.name} · ${tierPriceLabel(target, targetCadence)}`
    : "Free";
  // Only switches that charge the wallet card now can hit these outcomes.
  const effectiveOutcome: ChangeOutcome =
    target && crossBilling ? outcome : "paid";

  const confirm = (busy: boolean) => (
    <TierChangeConfirm
      membership={m}
      tiers={tiers}
      newPlan={newPlan}
      cadence={targetCadence}
      currentBilling={m.billing}
      busy={busy}
      previewOverride={preview}
      onConfirm={() => setStep(2)}
      onClose={() => setStep(0)}
    />
  );

  const after: MyMembership | "free" | "none" = !target
    ? fromOneTime
      ? staysSubscribed
        ? "free"
        : "none"
      : { ...m, cancelAtPeriodEnd: true }
    : effectiveOutcome !== "paid"
      ? m
      : ready?.immediate
        ? membershipOn(target, targetCadence === "year" ? "year" : "month")
        : {
            ...m,
            pendingPlan: {
              tierName: target.name,
              cadence: targetCadence,
              priceCents: tierPriceCents(target, targetCadence),
            },
          };

  const result: Step = !target
    ? {
        label: "Result",
        behind: fromOneTime ? (
          <>
            <Code>changeMembershipToFree</Code> sets the row{" "}
            <Code>canceled</Code> right away — there is no period to run out —
            then subscribes the reader for free. Nothing is refunded and Stripe
            isn't called.
          </>
        ) : (
          <>
            <Code>changeMembershipToFree</Code> sets{" "}
            <Code>cancel_at_period_end</Code> on the subscription, as before.
          </>
        ),
        check: [
          fromOneTime
            ? "Copy says the membership ended now, not at a period end."
            : "Copy still talks about the end of the billing period.",
        ],
        stage: (
          <MembershipUpdated
            detail={leftPaidPlanMessage({
              oneTime: fromOneTime,
              subscribed: staysSubscribed,
            })}
            onClose={() => setStep(4)}
          />
        ),
      }
    : effectiveOutcome === "no_card"
      ? {
          label: "No card",
          behind: (
            <>
              <Code>provisionWalletCard</Code> found no default payment method
              on the wallet and returned <Code>no_card</Code> before any charge.
            </>
          ),
          check: [
            "The toast points at billing settings; the confirm screen stays up.",
          ],
          stage: (
            <>
              <FireToast content={changePlanErrorMessage("no_card")} />
              {confirm(false)}
            </>
          ),
        }
      : effectiveOutcome === "action"
        ? {
            label: "Stripe page",
            behind:
              target.billing === "one_time" ? (
                <>
                  The switch invoice stayed open, so{" "}
                  <Code>changeMembership</Code> returns its{" "}
                  <Code>hostedInvoiceUrl</Code> and leaves the row alone. Once
                  paid, the invoice webhook matches{" "}
                  <Code>metadata.replaces</Code> to the row and completes the
                  switch.
                </>
              ) : (
                <>
                  The new subscription is <Code>incomplete</Code>. The row keeps
                  tracking the one-time purchase until the subscription goes
                  live, then <Code>reconcileUntrackedSubscription</Code> hands
                  it over (<Code>switchFromOneTime</Code>).
                </>
              ),
            check: [
              "The reader keeps their current plan until they pay.",
              "After paying, the row moves to the new plan with no second charge.",
            ],
            stage: (
              <HostedInvoiceStandIn
                amount={tierPriceLabel(target, targetCadence)}
              >
                The reader stays on {from.name} until this invoice is paid.
              </HostedInvoiceStandIn>
            ),
          }
        : {
            label: "Result",
            behind: !crossBilling ? (
              <>
                Unchanged subscription path: upgrades prorate and charge now,
                downgrades wait for the period end on a schedule.
              </>
            ) : target.billing === "one_time" ? (
              <>
                <Code>applyPaidOneTimeInvoice</Code>:{" "}
                {fromOneTime
                  ? "moves the row to the new tier and invoice."
                  : "releases any downgrade schedule, cancels the subscription now with prorate: false, then moves the row to cadence once with no period end."}
              </>
            ) : (
              <>
                Subscription active inline → the row now tracks it (
                <Code>stripe_invoice_id</Code> cleared, period end set).
              </>
            ),
            check: [
              `Copy names ${target.name} and “${tierPriceLabel(target, targetCadence)}”.`,
              ...(fromOneTime || target.billing === "one_time"
                ? ["No proration credit or refund appears in Stripe."]
                : []),
            ],
            stage: (
              <MembershipUpdated
                detail={planChangedMessage({
                  tierName: target.name,
                  price: tierPriceLabel(target, targetCadence),
                  immediate: !!ready?.immediate,
                  periodEnd,
                })}
                onClose={() => setStep(4)}
              />
            ),
          };

  const steps: Step[] = [
    {
      label: "Current plan",
      behind: (
        <>
          The member's grid is <Code>ChangePlanForm</Code>. Button verbs come
          from <Code>paidLabel</Code>: a different billing type is always
          “Switch for”.
        </>
      ),
      check: [
        fromOneTime
          ? "Status: “Lifetime access”, no Cancel. Current tier badged “Purchased”."
          : "Status: “Renews <date>” with Cancel membership.",
        "Click any other plan to walk its switch.",
      ],
      stage: (
        <MemberView
          membership={m}
          tiers={tiers}
          cadence={cadence}
          onCadenceChange={setCadence}
          onSelectPlan={(plan) => {
            setToId(plan.kind === "paid" ? plan.tier.id : "free");
            setStep(1);
          }}
        />
      ),
    },
    {
      label: "Confirm",
      behind: !target ? (
        <>No preview is fetched for a move to Free.</>
      ) : crossBilling ? (
        <>
          <Code>previewMembershipChange</Code> short-circuits through{" "}
          <Code>loadCrossBillingChange</Code>: no Stripe proration preview, just
          the new plan's full price with{" "}
          <Code>switchKind: {ready?.switchKind}</Code>.
        </>
      ) : (
        <>
          Stripe invoice preview, as before. The amount shown here is made up.
        </>
      ),
      check: !target
        ? [
            fromOneTime
              ? "Says the one-time membership ends now and isn't refunded."
              : "Says access continues until the period end.",
          ]
        : crossBilling
          ? [
              "States the full charge, and that nothing already paid is credited or refunded.",
              "From/to pills show the right price units.",
            ]
          : ["Proration or deferred-downgrade wording, unchanged."],
      stage: confirm(false),
    },
    {
      label: "Saving",
      behind: !target ? (
        <>
          <Code>changeMembershipToFree</Code> is running.
        </>
      ) : crossBilling ? (
        <>
          <Code>changeMembership</Code> → <Code>applyCrossBillingChange</Code>:
          clones the wallet card to the publisher's account, then{" "}
          {target.billing === "one_time"
            ? "charges a one-off invoice"
            : "creates the subscription"}{" "}
          with <Code>metadata.replaces</Code> set to the{" "}
          {fromOneTime ? "old invoice" : "old subscription"}.
        </>
      ) : (
        <>
          <Code>changeMembership</Code> on the existing subscription.
        </>
      ),
      check: ["Confirm button shows the loader and is disabled."],
      stage: confirm(true),
    },
    result,
    {
      label: "Afterwards",
      behind:
        after === "free" || after === "none" ? (
          <>
            The row is <Code>canceled</Code>, so the reader no longer resolves
            as a paid member anywhere.
          </>
        ) : after === m ? (
          <>The row is untouched until payment completes.</>
        ) : (
          <>
            Row now: <Code>cadence: {after.cadence}</Code>,{" "}
            <Code>period end: {after.currentPeriodEnd ? "set" : "null"}</Code>
            {after.pendingPlan ? ", pending_tier set" : ""}
            {after.cancelAtPeriodEnd ? ", cancel_at_period_end" : ""}.
          </>
        ),
      check:
        after === "free" || after === "none"
          ? [
              "Gated posts lock again immediately.",
              "Buying the same tier again charges in full.",
            ]
          : after === m
            ? ["Nothing changed on screen."]
            : [
                "Status line and badges match the new plan.",
                "The subscription.deleted webhook for a replaced subscription doesn't knock the row inactive.",
              ],
      stage:
        after === "free" || after === "none" ? (
          <NonMemberView
            tiers={tiers}
            free={after === "free"}
            cadence={cadence}
            onCadenceChange={setCadence}
          />
        ) : (
          <MemberView
            membership={after}
            tiers={tiers}
            cadence={cadence}
            onCadenceChange={setCadence}
          />
        ),
    },
  ];

  return (
    <MockViewer viewer={{ kind: "paid", membership: m }} tiers={tiers}>
      <Stepper
        steps={steps}
        index={step}
        onIndex={setStep}
        controls={
          <>
            <Control label="Jump to a switch">
              <div className="flex flex-wrap gap-1">
                {CHANGE_PRESETS.map((p) => {
                  const to = p.to === "free" ? "free" : p.to.id;
                  const selected = p.from.id === fromId && to === toId;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setFromId(p.from.id);
                        setToId(to);
                        setStep(1);
                      }}
                      className={`text-sm px-2 py-0.5 rounded-md border ${
                        selected
                          ? "border-accent-contrast text-accent-contrast font-bold"
                          : "border-border-light text-secondary hover:border-border"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </Control>
            <Control label="When the card is charged">
              <ToggleGroup
                value={outcome}
                onChange={setOutcome}
                options={[
                  ...OUTCOME_OPTIONS,
                  { value: "no_card", label: "No saved card" },
                ]}
              />
            </Control>
            {!target && (
              <Control label="After leaving">
                <ToggleGroup
                  value={staysSubscribed ? "yes" : "no"}
                  onChange={(v) => setStaysSubscribed(v === "yes")}
                  options={[
                    { value: "yes", label: "Stays subscribed free" },
                    { value: "no", label: "Not subscribed" },
                  ]}
                />
              </Control>
            )}
            <Control label="Switching">
              <div className="text-sm text-secondary">
                {from.name} → {targetLabel}
              </div>
            </Control>
          </>
        }
      />
    </MockViewer>
  );
}

// ───────────────────────── Reader: manage ─────────────────────────

const MANAGED: { label: string; membership: MyMembership; check: string[] }[] =
  [
    {
      label: "Subscription",
      membership: membershipOn(SUPPORTER),
      check: ["Baseline: “Renews <date>”, Change and Cancel."],
    },
    {
      label: "Cancelling",
      membership: membershipOn(SUPPORTER, "month", { cancelAtPeriodEnd: true }),
      check: ["Baseline: “Ends <date>”, Resume only."],
    },
    {
      label: "Pending downgrade",
      membership: membershipOn(PATRON, "month", {
        pendingPlan: {
          tierName: SUPPORTER.name,
          cadence: "month",
          priceCents: SUPPORTER.price_cents,
        },
      }),
      check: ["Baseline: “Switches to Supporter · $5/mo on <date>”."],
    },
    {
      label: "One-time",
      membership: membershipOn(LIFETIME),
      check: [
        "All three surfaces read “$100” and “Lifetime access”.",
        "Only a Change button — no Cancel, no Resume, no renewal date.",
        "Open Manage → Change: the real plan switcher opens with “Purchased” on Lifetime. Its confirm step calls the server and will show the generic fallback line here.",
      ],
    },
  ];

function Surface(props: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="text-xs uppercase tracking-wide text-tertiary font-bold">
        {props.title}
      </div>
      <div className="opaque-container p-3">{props.children}</div>
    </div>
  );
}

function ManageTrigger(props: { tiers: MembershipTiers }) {
  const user = useViewerSubscription(PUB);
  return (
    <ManageSubscription
      publicationUri={PUB}
      publicationUrl={PUB_URL}
      newsletterMode
      user={user}
      membershipTiers={props.tiers}
    />
  );
}

function ManageFlow() {
  let [step, setStep] = useState(3);
  const tiers = TIER_SETS.both;
  const steps: Step[] = MANAGED.map((variant) => ({
    label: variant.label,
    behind: (
      <>
        <Code>MyMembership</Code> now carries <Code>billing</Code> and{" "}
        <Code>priceCents</Code>; this row has{" "}
        <Code>cadence: {variant.membership.cadence}</Code>.{" "}
        <Code>MembershipActions</Code> returns only Change for a one-time
        membership.
      </>
    ),
    check: variant.check,
    stage: (
      <MockViewer
        viewer={{ kind: "paid", membership: variant.membership }}
        tiers={tiers}
      >
        <div className="grid sm:grid-cols-2 gap-4 items-start">
          <Surface title="Join page / modal status line">
            <PaidMembershipStatus
              membership={variant.membership}
              onCancel={() => {}}
              onResume={() => {}}
            />
          </Surface>
          <Surface title="Settings → Billing row">
            <MembershipRow membership={variant.membership} />
          </Surface>
          <Surface title="Manage Subscription (click to open)">
            <ManageTrigger tiers={tiers} />
          </Surface>
        </div>
      </MockViewer>
    ),
  }));
  return <Stepper steps={steps} index={step} onIndex={setStep} />;
}

// ───────────────────────── Publisher: tiers ─────────────────────────

const SETTINGS_TIERS: SettingsTier[] = [
  settingsTier(SUPPORTER, 3),
  settingsTier(PATRON, 0),
  settingsTier(LIFETIME, 2),
  settingsTier(FOUNDER, 0),
];

const PUBLICATION_DATA = {
  publication: {
    uri: PUB,
    publication_membership_settings: {
      enabled: true,
      subscriber_tier_name: null,
      subscriber_tier_description: null,
    },
    publication_membership_tiers: SETTINGS_TIERS,
  },
};

function PublisherFlow() {
  let [step, setStep] = useState(0);
  let [editing, setEditing] = useState<{ tier: SettingsTier | null } | null>(
    null,
  );
  const editorSteps: {
    label: string;
    tier: SettingsTier | null;
    behind: ReactNode;
    check: string[];
  }[] = [
    {
      label: "New tier",
      tier: null,
      behind: (
        <>
          Save sends <Code>billing</Code> and <Code>price_cents</Code> to{" "}
          <Code>upsertMembershipTier</Code>; a one-time tier gets a Stripe Price
          with no <Code>recurring</Code> interval and a null annual price.
        </>
      ),
      check: [
        "Subscription shows Monthly (/mo) and Annual (/yr); annual auto-fills at 10× until edited.",
        "One-time payment shows a single Price input with a “one-time” suffix.",
        "“processing fees” opens a popover inside the modal; Escape closes the popover, not the modal.",
        "Save is expected to fail here — there's no real publication.",
      ],
    },
    {
      label: "One-time, no members",
      tier: SETTINGS_TIERS[3],
      behind: (
        <>
          With no members the billing type can still change; switching it mints
          a new Price and archives the old one.
        </>
      ),
      check: ["Toggle is present with One-time payment selected."],
    },
    {
      label: "One-time, 2 members",
      tier: SETTINGS_TIERS[2],
      behind: (
        <>
          Members already paid, so <Code>upsertMembershipTier</Code> lets the
          price change but rejects a billing change with{" "}
          <Code>tier_has_members</Code>.
        </>
      ),
      check: [
        "Toggle is replaced by “it can't be switched to a subscription”.",
        "Price input is still editable.",
      ],
    },
    {
      label: "Subscription, 3 members",
      tier: SETTINGS_TIERS[0],
      behind: <>Unchanged rule: a subscription tier with members is frozen.</>,
      check: [
        "Message says price and billing can't change; both inputs disabled.",
      ],
    },
  ];
  const list = (
    <div className="max-w-xl mx-auto">
      <TierSettings publicationUri={PUB} />
    </div>
  );
  const steps: Step[] = [
    {
      label: "Tier list",
      behind: (
        <>
          Sorted by <Code>compareTiersByBillingAndPrice</Code>: subscriptions
          first, then one-time, each cheapest first.
        </>
      ),
      check: [
        "One-time rows show a single “$100” pill; subscriptions show /mo and /yr.",
        "The pencil on each row opens the real editor for that tier.",
      ],
      stage: list,
    },
    ...editorSteps.map(
      (s): Step => ({
        label: s.label,
        behind: s.behind,
        check: s.check,
        stage: (
          <div className="flex flex-col gap-4">
            <div className="flex justify-center">
              <ButtonPrimary
                type="button"
                onClick={() => setEditing({ tier: s.tier })}
              >
                Open the editor · {s.label}
              </ButtonPrimary>
            </div>
            {list}
          </div>
        ),
      }),
    ),
  ];
  return (
    <SWRConfig
      value={{
        provider: newCache,
        revalidateOnMount: false,
        revalidateIfStale: false,
        revalidateOnFocus: false,
        revalidateOnReconnect: false,
      }}
    >
      <PublicationSWRDataProvider
        publication_rkey={PUB_RKEY}
        publication_did={PUB_DID}
        publication_data={PUBLICATION_DATA as any}
      >
        <Stepper steps={steps} index={step} onIndex={setStep} />
        {editing && (
          <TierEditorModal
            publicationUri={PUB}
            tier={editing.tier}
            onClose={() => setEditing(null)}
            onSaved={async () => setEditing(null)}
          />
        )}
      </PublicationSWRDataProvider>
    </SWRConfig>
  );
}

// ───────────────────────── Paywall & upsells ─────────────────────────

type GateChoice = "paid" | "lifetime" | "supporter";
type ViewerChoice = "none" | "free" | "supporter" | "lifetime";

const GATES: Record<GateChoice, GatePolicy> = {
  paid: { audience: "paid" },
  lifetime: { audience: "tiers", tierIds: [LIFETIME.id] },
  supporter: { audience: "tiers", tierIds: [SUPPORTER.id] },
};

function UpsellFlow() {
  let [tierSet, setTierSet] = useState<TierSet>("both");
  let [gate, setGate] = useState<GateChoice>("paid");
  let [viewerChoice, setViewerChoice] = useState<ViewerChoice>("none");
  let [picker, setPicker] = useState<GatePolicy>({ audience: "paid" });
  let [cadence, setCadence] = useState<Cadence>("month");
  let [step, setStep] = useState(0);

  const tiers = TIER_SETS[tierSet];
  const gatePolicy = GATES[gate];
  const viewer: Viewer =
    viewerChoice === "none" || viewerChoice === "free"
      ? { kind: viewerChoice }
      : {
          kind: "paid",
          membership: membershipOn(
            viewerChoice === "supporter" ? SUPPORTER : LIFETIME,
          ),
        };
  const unlocking = tiers.paid.filter((t) =>
    membershipUnlocksGatedPost({ kind: "paid", tierId: t.id }, gatePolicy),
  );
  const startingPrice = fromPriceLabel(unlocking);
  const unlocked =
    viewer.kind === "paid" &&
    membershipUnlocksGatedPost(
      { kind: "paid", tierId: viewer.membership.tierId },
      gatePolicy,
    );

  const steps: Step[] = [
    {
      label: "Paywall",
      behind: (
        <>
          <Code>fromPriceLabel</Code> over the tiers this gate admits: the
          cheapest price per billing type. Currently{" "}
          <Code>{startingPrice ?? "null"}</Code>.
        </>
      ),
      check: [
        "Both types: “$5/mo or $100”. One type only: just that price.",
        "A member on a tier the gate doesn't admit sees “Upgrade your membership” with “Available starting from …”.",
        "A Lifetime buyer unlocks a Lifetime-only gate; a Supporter doesn't (and the reverse).",
      ],
      stage: unlocked ? (
        <p className="text-center text-secondary py-6">
          This viewer's tier unlocks the post, so no paywall renders.
        </p>
      ) : (
        <div className="max-w-prose mx-auto">
          <DocumentProvider
            value={
              {
                publication: {
                  uri: PUB,
                  name: PUB_NAME,
                  newsletterMode: true,
                  record: { name: PUB_NAME },
                },
                membersOnly: { gated: true, tiers, gatePolicy },
              } as any
            }
          >
            <MembersOnlyPaywall />
          </DocumentProvider>
        </div>
      ),
    },
    {
      label: "Join grid badges",
      behind: (
        <>
          The paywall opens the join grid with the gate policy; each tier it
          admits gets an “Unlocks post” badge.
        </>
      ),
      check: [
        "Badges sit on the right cards in both rows.",
        "The divider between the rows doesn't collide with a badge.",
      ],
      stage:
        viewer.kind === "paid" ? (
          <div className="memberSignUp flex flex-col max-w-3xl mx-auto">
            <JoinHeader member />
            <PaidMembershipStatus
              membership={viewer.membership}
              onCancel={() => {}}
              onResume={() => {}}
            />
            <TierGrid
              tiers={tiers}
              cadence={cadence}
              onCadenceChange={setCadence}
              busyPlan={null}
              currentMembership={{
                kind: "paid",
                tierId: viewer.membership.tierId,
              }}
              gatePolicy={gatePolicy}
              onSelectPlan={() => {}}
            />
          </div>
        ) : (
          <NonMemberView
            tiers={tiers}
            free={viewer.kind === "free"}
            cadence={cadence}
            onCadenceChange={setCadence}
            gatePolicy={gatePolicy}
          />
        ),
    },
    {
      label: "Newsletter upsell",
      behind: (
        <>
          <Code>broadcastPostEmail</Code> passes{" "}
          <Code>membersUpsell.startingPrice</Code> (the same label) to the post
          email in place of <Code>cheapestMonthlyCents</Code>.
        </>
      ),
      check: [
        "Send a real test newsletter of a gated post to a non-member to see the rendered email.",
      ],
      stage: (
        <div className="max-w-md mx-auto">
          <StandIn title="Members upsell in the post email">
            Subscribe to see the full content — become a member of {PUB_NAME}
            {startingPrice ? ` starting at ${startingPrice}` : ""}.
          </StandIn>
        </div>
      ),
    },
    {
      label: "Editor audience picker",
      behind: (
        <>
          The paywall block and the questions block list tiers with{" "}
          <Code>tierBasePriceLabel</Code>, subscriptions first. Gating still
          stores tier ids.
        </>
      ),
      check: [
        "One-time tiers read “$100”, with no “/mo”.",
        "Picking a subset stores those tier ids; picking all collapses to “paid”.",
      ],
      stage: (
        <div className="flex flex-col gap-2 items-center">
          <div className="w-full max-w-sm opaque-container p-3">
            <AudienceChecklist
              tiers={tiers.paid}
              value={picker}
              onChange={setPicker}
            />
          </div>
          <Code>{JSON.stringify(picker)}</Code>
        </div>
      ),
    },
  ];

  return (
    <MockViewer viewer={viewer} tiers={tiers}>
      <Stepper
        steps={steps}
        index={step}
        onIndex={setStep}
        controls={
          <>
            <Control label="Publication offers">
              <ToggleGroup
                value={tierSet}
                onChange={setTierSet}
                options={TIER_SET_OPTIONS}
              />
            </Control>
            <Control label="Post is gated to">
              <ToggleGroup
                value={gate}
                onChange={setGate}
                options={[
                  { value: "paid", label: "Any paid tier" },
                  { value: "lifetime", label: "Lifetime only" },
                  { value: "supporter", label: "Supporter only" },
                ]}
              />
            </Control>
            <Control label="Viewer">
              <ToggleGroup
                value={viewerChoice}
                onChange={setViewerChoice}
                options={[
                  { value: "none", label: "Not subscribed" },
                  { value: "free", label: "Free" },
                  { value: "supporter", label: "On Supporter" },
                  { value: "lifetime", label: "Bought Lifetime" },
                ]}
              />
            </Control>
          </>
        }
      />
    </MockViewer>
  );
}

// ───────────────────────── Page ─────────────────────────

const FLOWS = [
  {
    id: "join",
    who: "Reader",
    title: "Join a tier",
    summary:
      "Tier grid → payment → charge → success or Stripe's page → member view.",
    Component: JoinFlow,
  },
  {
    id: "change",
    who: "Reader",
    title: "Switch plans",
    summary:
      "Every move between subscription, one-time and free: confirm copy, charge outcome, and the state it leaves behind.",
    Component: ChangeFlow,
  },
  {
    id: "manage",
    who: "Reader",
    title: "Manage a membership",
    summary:
      "The three places a membership is listed, compared across membership states.",
    Component: ManageFlow,
  },
  {
    id: "tiers",
    who: "Publisher",
    title: "Create and edit tiers",
    summary:
      "The dashboard tier list and the editor's billing toggle and locks.",
    Component: PublisherFlow,
  },
  {
    id: "upsell",
    who: "Reader",
    title: "Paywall and upsells",
    summary:
      "Starting-price copy on the paywall and in email, unlock badges, and the editor's audience picker.",
    Component: UpsellFlow,
  },
] as const;

type FlowId = (typeof FLOWS)[number]["id"];

export default function OneTimeTierFlowsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  let [flowId, setFlowId] = useState<FlowId>("join");

  useEffect(() => {
    const fromHash = FLOWS.find((f) => f.id === window.location.hash.slice(1));
    if (fromHash) setFlowId(fromHash.id);
  }, []);

  const flow = FLOWS.find((f) => f.id === flowId)!;
  const Flow = flow.Component;

  return (
    <PublicationThemeProvider pub_creator={PUB_DID}>
      <div className="min-h-screen bg-bg-leaflet">
        <div className="max-w-5xl mx-auto px-4 py-8 flex flex-col gap-5">
          <header className="flex flex-col gap-2">
            <h1>One-time membership tiers — flows</h1>
            <p className="text-secondary leading-snug max-w-prose">
              Click through each screen in order, or use ← and →. Everything is
              the real component on mock data except the dashed boxes, which
              stand in for Stripe. For the per-change sign-off list, see the{" "}
              <a href="/test/one-time-tiers">review checklist</a>.
            </p>
          </header>
          <nav className="flex flex-wrap gap-2">
            {FLOWS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-current={f.id === flowId ? "page" : undefined}
                onClick={() => {
                  setFlowId(f.id);
                  window.history.replaceState(null, "", `#${f.id}`);
                }}
                className={`text-left px-3 py-1.5 rounded-lg border ${
                  f.id === flowId
                    ? "border-accent-contrast bg-bg-page"
                    : "border-border-light hover:border-border"
                }`}
              >
                <div className="text-xs uppercase tracking-wide text-tertiary font-bold">
                  {f.who}
                </div>
                <div
                  className={`font-bold ${f.id === flowId ? "text-accent-contrast" : "text-secondary"}`}
                >
                  {f.title}
                </div>
              </button>
            ))}
          </nav>
          <section className="flex flex-col gap-4">
            <p className="text-secondary leading-snug max-w-prose">
              {flow.summary}
            </p>
            <Flow key={flow.id} />
          </section>
        </div>
      </div>
    </PublicationThemeProvider>
  );
}
