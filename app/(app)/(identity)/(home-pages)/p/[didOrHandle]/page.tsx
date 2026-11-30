import { notFound } from "next/navigation";
import { resolveVerifiedDid } from "app/(app)/(published)/p/[didOrHandle]/resolveDid";
import { getProfilePosts } from "./getProfilePosts";
import { ProfilePostsContent } from "./PostsContent";

export default async function ProfilePostsPage(props: {
  params: Promise<{ didOrHandle: string }>;
}) {
  let params = await props.params;
  let did = await resolveVerifiedDid(decodeURIComponent(params.didOrHandle));
  if (!did) notFound();

  const { posts, nextCursor } = await getProfilePosts(did);

  return (
    <ProfilePostsContent did={did} posts={posts} nextCursor={nextCursor} />
  );
}
