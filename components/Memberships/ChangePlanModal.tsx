"use client";
import { refreshIdentityData } from "components/IdentityProvider";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLocalizedDate } from "src/hooks/useLocalizedDate";
import { ButtonPrimary, ButtonSecondary } from "components/Buttons";
import { DotLoader } from "components/utils/DotLoader";
import { Modal, useModalBack } from "components/Modal";
import { useToaster } from "components/Toast";
import {
  changeMembershipToFree,
  changeMembership,
  type MyMembership,
} from "actions/memberships";
import { TierChangeConfirm } from "components/Memberships/TierChangeConfirm";
import { mutateMyMembership } from "components/Memberships/useMyMembership";
import { useMembershipTiers } from "components/Memberships/useMembershipTiers";
import {
  TierGrid,
  formatPrice,
  priceLabel,
  effectiveCadence,
  tierPriceLabel,
  type MembershipPlan,
  type Cadence,
} from "components/Memberships/TierGrid";
import type { GatePolicy, MembershipTiers, WiderRelease } from "src/membership";

export function membershipPrice(m: MyMembership): string | null {
  const cents = m.cadence === "year" ? m.annualPriceCents : m.priceCents;
  if (cents == null) return null;
  return priceLabel(
    cents,
    m.cadence === "once" ? "once" : m.cadence === "year" ? "year" : "month",
  );
}

export const isOneTimeMembership = (m: { cadence: string | null }) =>
  m.cadence === "once";

// "Switches to Supporter · $5/mo on Sep 1" for a scheduled downgrade.
export function pendingPlanLabel(
  m: MyMembership,
  formattedDate: string,
): string | null {
  const p = m.pendingPlan;
  if (!p) return null;
  const price =
    p.priceCents == null
      ? ""
      : ` · ${formatPrice(p.priceCents)}/${p.cadence === "year" ? "yr" : "mo"}`;
  const when = formattedDate ? ` on ${formattedDate}` : "";
  return `Switches to ${p.tierName ?? "another plan"}${price}${when}`;
}

export const changePlanErrorMessage = (error: string) =>
  error === "no_card"
    ? "Add a card in your billing settings to change plans."
    : error === "already_on_plan"
      ? "You're already on this plan."
      : "Couldn't change plans. Please try again.";

export function planChangedMessage(args: {
  tierName: string;
  price: string;
  immediate: boolean;
  // Formatted period end; empty when the membership has none.
  periodEnd: string;
}) {
  return args.immediate
    ? `You're now on the ${args.tierName} plan, at ${args.price}.`
    : `You'll move to the ${args.tierName} plan, at ${args.price}, ${
        args.periodEnd
          ? `on ${args.periodEnd}`
          : "at the end of your billing period"
      }.`;
}

export function leftPaidPlanMessage(args: {
  oneTime: boolean;
  // Whether the reader stays on as a free subscriber.
  subscribed: boolean;
}) {
  if (args.oneTime)
    return args.subscribed
      ? "You're now on the free plan."
      : "Your membership has ended.";
  return args.subscribed
    ? "You'll move to the free plan at the end of your billing period."
    : "Your membership expires at the end of your billing period.";
}

export function MembershipUpdated(props: {
  detail: string;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 w-full max-w-sm mx-auto text-center justify-center">
      <div className="text-secondary leading-snug flex flex-col">
        <strong>Your membership has been updated!</strong>
        <p>{props.detail}</p>
      </div>
      <ButtonPrimary type="button" fullWidth onClick={props.onClose}>
        Close
      </ButtonPrimary>
    </div>
  );
}

export function isMembershipActive(status: string | null): boolean {
  return status === "active" || status === "trialing";
}

export function MembershipActions(props: {
  membership: MyMembership;
  onChangePlan: () => void;
  onResume: () => void;
  onCancel?: () => void;
}) {
  const m = props.membership;

  if (!isMembershipActive(m.status)) return null;
  // One-time memberships don't renew, so there's nothing to cancel or resume;
  // leaving is a change to the free tier.
  if (isOneTimeMembership(m))
    return (
      <ButtonPrimary
        className="text-sm"
        type="button"
        compact
        onClick={props.onChangePlan}
      >
        Change
      </ButtonPrimary>
    );
  return (
    <>
      {m.cancelAtPeriodEnd ? (
        <ButtonPrimary
          className="text-sm"
          type="button"
          compact
          onClick={props.onResume}
        >
          Resume
        </ButtonPrimary>
      ) : (
        <>
          <ButtonPrimary
            className="text-sm"
            type="button"
            compact
            onClick={props.onChangePlan}
          >
            Change
          </ButtonPrimary>
          {props.onCancel && (
            <ButtonSecondary
              className="text-sm"
              type="button"
              compact
              onClick={props.onCancel}
            >
              Cancel
            </ButtonSecondary>
          )}
        </>
      )}
    </>
  );
}

export function ChangePlanModal(props: {
  membership: MyMembership;
  onClose: () => void;
  onSuccess?: () => void;
  title?: string;
  gatePolicy?: GatePolicy | null;
  widerRelease?: WiderRelease | null;
}) {
  return (
    <Modal
      open
      onOpenChange={(o) => !o && props.onClose()}
      title={
        <h2 className="mx-auto text-center pb-2">
          {props.title ? props.title : "Change your membership"}
        </h2>
      }
      className="max-w-full w-fit bg-[var(--color-bg-light)]!"
      sheetOnMobile
    >
      <ChangePlanForm
        membership={props.membership}
        gatePolicy={props.gatePolicy}
        widerRelease={props.widerRelease}
        onSuccess={() => {
          props.onSuccess?.();
          props.onClose();
        }}
      />
    </Modal>
  );
}

export function ChangePlanForm(props: {
  membership: MyMembership;
  onSuccess: () => void;
  gatePolicy?: GatePolicy | null;
  widerRelease?: WiderRelease | null;
  // Skips the tiers fetch when the host already has them (the join flow).
  tiers?: MembershipTiers;
}) {
  const m = props.membership;
  const toaster = useToaster();
  const router = useRouter();

  const { tiers: fetchedTiers } = useMembershipTiers(
    props.tiers ? undefined : m.publication,
  );
  const tiers = props.tiers ?? fetchedTiers;
  const [cadence, setCadence] = useState<Cadence>(
    m.cadence === "year" ? "year" : "month",
  );
  const [confirmPlan, setConfirmPlan] = useState<MembershipPlan | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useModalBack(confirmPlan ? () => setConfirmPlan(null) : null);
  const periodEnd = useLocalizedDate(m.currentPeriodEnd ?? "", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const finish = (detail: string) => {
    setConfirmPlan(null);
    setChanged(detail);
    mutateMyMembership(m.publication);
    refreshIdentityData();
    router.refresh();
  };

  const save = async (plan: Extract<MembershipPlan, { kind: "paid" }>) => {
    if (saving) return;
    setSaving(true);
    const res = await changeMembership({
      membershipId: m.id,
      tierId: plan.tier.id,
      cadence: effectiveCadence(plan.tier, cadence),
    });
    if (!res.ok) {
      setSaving(false);
      toaster({ type: "error", content: changePlanErrorMessage(res.error) });
      return;
    }
    // The new plan's first charge needs authentication or was declined:
    // finish on Stripe's page; the current plan stays until it's paid.
    if (res.value.hostedInvoiceUrl) {
      window.location.href = res.value.hostedInvoiceUrl;
      return;
    }
    setSaving(false);
    finish(
      planChangedMessage({
        tierName: plan.tier.name,
        price: tierPriceLabel(plan.tier, cadence),
        immediate: res.value.immediate,
        periodEnd: m.currentPeriodEnd ? periodEnd : "",
      }),
    );
  };

  const downgrade = async () => {
    if (saving) return;
    setSaving(true);
    const res = await changeMembershipToFree({
      membershipId: m.id,
      publicationUri: m.publication,
    });
    setSaving(false);
    if (!res.ok) {
      toaster({
        type: "error",
        content: "We couldn't downgrade your plan. Please try again!",
      });
      return;
    }
    finish(
      leftPaidPlanMessage({
        oneTime: isOneTimeMembership(m),
        subscribed: res.value.subscribed,
      }),
    );
  };

  if (changed)
    return <MembershipUpdated detail={changed} onClose={props.onSuccess} />;

  if (!tiers)
    return (
      <div className="flex justify-center py-8">
        <DotLoader />
      </div>
    );

  if (confirmPlan)
    return (
      <TierChangeConfirm
        membership={m}
        tiers={tiers}
        newPlan={confirmPlan}
        cadence={
          confirmPlan.kind === "paid"
            ? effectiveCadence(confirmPlan.tier, cadence)
            : "month"
        }
        currentBilling={m.billing}
        busy={saving}
        onConfirm={() =>
          confirmPlan.kind === "subscriber" ? downgrade() : save(confirmPlan)
        }
        onClose={() => setConfirmPlan(null)}
      />
    );

  return (
    <div className="flex flex-col gap-3 max-w-3xl pb-3">
      <TierGrid
        tiers={tiers}
        cadence={cadence}
        onCadenceChange={setCadence}
        busyPlan={null}
        currentMembership={{ kind: "paid", tierId: m.tierId }}
        gatePolicy={props.gatePolicy}
        widerRelease={props.widerRelease}
        // A change on a cancelled subscription would bill the new plan while
        // leaving the cancellation in place, so it has to be resumed first.
        onSelectPlan={(plan) =>
          m.cancelAtPeriodEnd
            ? toaster({
                type: "error",
                content: "Resume your membership to change plans.",
              })
            : setConfirmPlan(plan)
        }
      />
    </div>
  );
}
