import {
  pickActiveMembership,
  resolvePublicationMembership,
  type MembershipStatusFields,
  type ResolvedPublicationMembership,
} from "src/membership";
import { publicationUriVariants } from "src/utils/publicationUriVariants";

// The one viewer-facing shape for "how am I subscribed to this publication",
// derived from the three underlying tables (atproto subscription row, email
// subscriber rows, paid membership row). Client-safe: used by
// useViewerSubscription off the identity payload's SUBSCRIPTION_STATE_EMBEDS.
export type SubscriptionState = {
  // Any form of subscription, including an active membership. The atproto
  // record is the root for linked accounts, but an email-only identity's email
  // row (or membership) counts on its own.
  subscribed: boolean;
  atprotoSubscribed: boolean;
  // A confirmed email row = email delivery on. Muting email flips the row to
  // `unsubscribed`; there is no separate "muted" state.
  emailEnabled: boolean;
  // The application-level relationship. Free membership is synthesized from
  // subscription state; only paid membership has a persisted billing row.
  membership: ResolvedPublicationMembership | null;
};

export function deriveSubscriptionState(
  publicationUri: string | undefined,
  rows: {
    subscriptions?: { publication: string }[] | null;
    emailSubscribers?: { publication: string; state: string }[] | null;
    memberships?:
      | ({ publication: string } & MembershipStatusFields & {
            tier: string;
          })[]
      | null;
  },
): SubscriptionState {
  // The page and the row can each hold either the legacy or migrated uri.
  const uris = publicationUri ? publicationUriVariants(publicationUri) : [];
  const atprotoSubscribed = (rows.subscriptions ?? []).some((s) =>
    uris.includes(s.publication),
  );
  const emailEnabled = (rows.emailSubscribers ?? []).some(
    (s) => uris.includes(s.publication) && s.state === "confirmed",
  );
  const paidMembership = publicationUri
    ? pickActiveMembership(
        (rows.memberships ?? []).filter((m) => uris.includes(m.publication)),
        publicationUri,
      )
    : null;
  const subscribed = atprotoSubscribed || emailEnabled || !!paidMembership;
  return {
    subscribed,
    atprotoSubscribed,
    emailEnabled,
    membership: resolvePublicationMembership({
      isSubscriber: subscribed,
      paidMembership,
    }),
  };
}
