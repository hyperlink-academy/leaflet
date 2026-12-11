"use client";
import { useState } from "react";
import { notFound } from "next/navigation";
import { IdentityContext, type Identity } from "components/IdentityProvider";
import { ToggleGroup } from "components/ToggleGroup";
import { PaidSubscribeButton } from "components/Subscribe/PaidSubscribeButton";
import { PublicationThemeProvider } from "components/ThemeManager/PublicationThemeProvider";
import { JoinMembershipModal } from "components/Memberships/JoinMembershipModal";
import { ButtonSecondary } from "components/Buttons";
import type { MembershipJoinViewer } from "actions/publications/joinMembership";
import type { MembershipTiers } from "src/membership";

const PUBLICATION_URI = "at://did:plc:example/pub.leaflet.publication/test";
const PUBLICATION_URL = "https://example.leaflet.pub";

const MEMBERSHIP_TIERS: MembershipTiers = {
  subscriber: {
    name: "Free",
    description: "Follow along with public posts.",
  },
  paid: [
    {
      id: "tier-supporter",
      name: "Supporter",
      description: "Unlock members-only posts.",
      billing: "recurring",
      price_cents: 500,
      annual_price_cents: 5000,
    },
    {
      id: "tier-patron",
      name: "Patron",
      description: "Everything, plus our undying gratitude.",
      billing: "recurring",
      price_cents: 1000,
      annual_price_cents: null,
    },
    {
      id: "tier-lifetime",
      name: "Lifetime",
      description: "Pay once, read forever.",
      billing: "one_time",
      price_cents: 10000,
      annual_price_cents: null,
    },
  ],
};

// Build a logged-in identity with both an email and a handle so either
// subscribe mode can one-click.
function makeIdentity(subscribed: boolean): Identity {
  return {
    atp_did: "did:plc:example",
    email: "reader@example.com",
    bsky_profiles: { handle: "reader.bsky.social" },
    publication_subscriptions: subscribed
      ? [{ publication: PUBLICATION_URI }]
      : [],
    publication_email_subscribers: subscribed
      ? [{ publication: PUBLICATION_URI, state: "confirmed" }]
      : [],
    publication_memberships: [],
  } as unknown as Identity;
}

function MockIdentity(props: {
  identity: Identity | null;
  children: React.ReactNode;
}) {
  return (
    <IdentityContext.Provider
      value={{
        identity: props.identity,
        mutate: (async () => props.identity) as any,
        identityPending: false,
      }}
    >
      {props.children}
    </IdentityContext.Provider>
  );
}

function Checkbox(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      className={`flex items-center gap-1.5 text-sm select-none ${props.disabled ? "text-tertiary" : "text-secondary"}`}
    >
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      {props.label}
    </label>
  );
}

// Non-default heading and body fonts, so the theme fonts the modal picks up are
// visibly different from the app's default Quattro.
const THEME_FONTS = {
  theme: { headingFont: "lora", bodyFont: "atkinson-hyperlegible" },
} as const;

export default function PaidSubscribePreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  let [subscribeVia, setSubscribeVia] = useState<"email" | "handle">("email");
  let [loggedIn, setLoggedIn] = useState(false);
  let [subscribed, setSubscribed] = useState(false);
  let [paidMember, setPaidMember] = useState(false);
  let [modalOpen, setModalOpen] = useState(false);
  let [themeFonts, setThemeFonts] = useState(true);

  // Only a signed-in reader can be a known subscriber.
  const isSubscribed = loggedIn && subscribed;
  const isPaidMember = loggedIn && paidMember;
  const identity = loggedIn ? makeIdentity(isSubscribed) : null;
  const viewer: MembershipJoinViewer = {
    loggedIn,
    hasEmail: loggedIn,
    isOwner: false,
    paidMembership: isPaidMember
      ? {
          id: "membership-1",
          tierId: "tier-supporter",
          cadence: "month",
          currentPeriodEnd: "2026-09-01T00:00:00.000Z",
        }
      : null,
  };

  return (
    <PublicationThemeProvider
      record={themeFonts ? (THEME_FONTS as any) : undefined}
      pub_creator="did:plc:example"
    >
      <div className="min-h-screen flex flex-col items-center justify-center gap-8 p-6">
        <h1>Paid Subscribe Button</h1>
        <div className="flex items-center gap-4 flex-wrap justify-center">
          <ToggleGroup
            value={subscribeVia}
            onChange={setSubscribeVia}
            options={[
              { value: "email", label: "Email subscribe" },
              { value: "handle", label: "Handle subscribe" },
            ]}
          />
          <Checkbox
            label="logged in"
            checked={loggedIn}
            onChange={setLoggedIn}
          />
          <Checkbox
            label="already subscribed"
            checked={subscribed}
            disabled={!loggedIn}
            onChange={setSubscribed}
          />
          <Checkbox
            label="paid member"
            checked={paidMember}
            disabled={!loggedIn}
            onChange={setPaidMember}
          />
          <Checkbox
            label="theme fonts"
            checked={themeFonts}
            onChange={setThemeFonts}
          />
        </div>
        <MockIdentity identity={identity}>
          <PaidSubscribeButton
            // Remount when a toggle flips so the modal's internal state resets.
            key={`${subscribeVia}-${loggedIn}-${isSubscribed}-${isPaidMember}`}
            publicationUri={PUBLICATION_URI}
            publicationUrl={PUBLICATION_URL}
            publicationName="Test Publication"
            publicationDescription="A publication for previewing the paid subscribe flow."
            newsletterMode={subscribeVia === "email"}
            tiers={MEMBERSHIP_TIERS}
            viewerOverride={viewer}
          />
          {/* A subscribed viewer gets the manage control instead of Subscribe, so
            the join modal needs its own way in to stay previewable. */}
          <ButtonSecondary compact onClick={() => setModalOpen(true)}>
            Open join modal
          </ButtonSecondary>
          <JoinMembershipModal
            key={`modal-${subscribeVia}-${loggedIn}-${isSubscribed}-${isPaidMember}`}
            open={modalOpen}
            onOpenChange={setModalOpen}
            publicationUri={PUBLICATION_URI}
            publicationUrl={PUBLICATION_URL}
            publicationName="Test Publication"
            newsletterMode={subscribeVia === "email"}
            tiers={MEMBERSHIP_TIERS}
            viewerOverride={viewer}
          />
        </MockIdentity>
        <p className="text-tertiary text-sm max-w-md text-center">
          Tier clicks call the real server actions against a fake publication,
          so expect error toasts past the first step — this page is for
          eyeballing the modal states.
        </p>
      </div>
    </PublicationThemeProvider>
  );
}
