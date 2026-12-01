import type { Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import type { FactInput } from "src/replicache/mutations";
import { fetchBlueskyPostThread } from "src/utils/addLinkBlock";
import { blueskyPostWebURL } from "src/utils/blueskyPostReference";
import type { BuildResult } from "./htmlToBlocks";

// Start with a usable link. This also gives Undo/Redo a complete snapshot
// without depending on when Bluesky responds.
export function stageBlueskyPostLinks(
  facts: FactInput[],
  posts: BuildResult["blueskyPosts"],
) {
  if (posts.length === 0) return [];
  const refs = new Map(posts.map(({ entityID, uri }) => [entityID, uri]));
  const staged: BuildResult["blueskyPosts"] = [];
  for (const fact of facts.slice()) {
    if (fact.attribute !== "block/type" || fact.data.value !== "bluesky-post")
      continue;
    const uri = refs.get(fact.entity);
    if (!uri) continue;
    staged.push({ entityID: fact.entity, uri });
    fact.data = { type: "block-type-union", value: "link" };
    facts.push(
      {
        entity: fact.entity,
        attribute: "link/url",
        data: { type: "string", value: blueskyPostWebURL(uri) },
      },
      {
        entity: fact.entity,
        attribute: "bluesky-post/url",
        data: { type: "string", value: uri },
      },
    );
  }
  return staged;
}

export async function hydrateBlueskyPosts(
  rep: Pick<Replicache<ReplicacheMutators>, "mutate">,
  posts: BuildResult["blueskyPosts"],
  fetchThread = fetchBlueskyPostThread,
) {
  const threads = new Map<string, ReturnType<typeof fetchThread>>();
  await Promise.allSettled(
    posts.map(async ({ entityID, uri }) => {
      let pending = threads.get(uri);
      if (!pending) {
        pending = fetchThread(uri).catch(() => undefined);
        threads.set(uri, pending);
      }
      const post = await pending;
      await rep.mutate.finishPastedBlueskyPost({
        entity: entityID,
        uri,
        linkURL: blueskyPostWebURL(uri),
        ...(post ? { post } : {}),
        ignoreUndo: true,
      });
    }),
  );
}
