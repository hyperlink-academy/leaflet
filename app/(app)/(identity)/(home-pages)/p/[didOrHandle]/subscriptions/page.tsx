import { resolveVerifiedDid } from "app/(app)/(published)/p/[didOrHandle]/resolveDid";
import { getSubscriptions } from "actions/reader/getSubscriptions";
import { ProfileSubscriptionsContent } from "./SubscriptionsContent";

export default async function ProfileSubscriptionsPage(props: {
  params: Promise<{ didOrHandle: string }>;
}) {
  const params = await props.params;
  const didOrHandle = decodeURIComponent(params.didOrHandle);

  const did = await resolveVerifiedDid(didOrHandle);
  if (!did) return null;

  const { subscriptions, nextCursor } = await getSubscriptions(did);

  return (
    <>
      <div className="spacer h-4 w-full" />
      <ProfileSubscriptionsContent
        did={did}
        subscriptions={subscriptions}
        nextCursor={nextCursor}
      />
    </>
  );
}
