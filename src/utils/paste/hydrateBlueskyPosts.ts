import type { FactInput } from "src/replicache/mutations";
import { fetchBlueskyPostThread } from "src/utils/addLinkBlock";
import { blueskyPostWebURL } from "src/utils/blueskyPostReference";
import type { BuildResult } from "./htmlToBlocks";

export async function hydrateBlueskyPosts(
  facts: FactInput[],
  posts: BuildResult["blueskyPosts"],
  fetchThread = fetchBlueskyPostThread,
): Promise<Set<string>> {
  const threads = new Map<string, ReturnType<typeof fetchThread>>();
  const fallbacks = new Set<string>();
  const blueskyBlocks = new Set(
    facts.flatMap((fact) =>
      fact.attribute === "block/type" && fact.data.value === "bluesky-post"
        ? [fact.entity]
        : [],
    ),
  );
  const refs = new Map(
    posts
      .filter(({ entityID }) => blueskyBlocks.has(entityID))
      .map(({ entityID, uri }) => [entityID, uri]),
  );
  const additions = await Promise.all(
    [...refs].map(async ([entityID, uri]) => {
      let pending = threads.get(uri);
      if (!pending) {
        pending = fetchThread(uri).catch(() => undefined);
        threads.set(uri, pending);
      }
      const thread = await pending;
      if (thread)
        return {
          entity: entityID,
          attribute: "block/bluesky-post",
          data: { type: "bluesky-post", value: thread },
        } satisfies FactInput;

      fallbacks.add(entityID);
      return {
        entity: entityID,
        attribute: "link/url",
        data: { type: "string", value: blueskyPostWebURL(uri) },
      } satisfies FactInput;
    }),
  );
  for (const fact of facts) {
    if (fact.attribute === "block/type" && fallbacks.has(fact.entity))
      fact.data = { type: "block-type-union", value: "link" };
  }
  facts.push(...additions);
  return fallbacks;
}
