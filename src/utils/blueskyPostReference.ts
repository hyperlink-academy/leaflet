import { AtUri } from "@atproto/syntax";

export function blueskyPostURI(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("at://")) return;
  try {
    const uri = new AtUri(value);
    if (
      uri.collection === "app.bsky.feed.post" &&
      uri.host &&
      uri.rkey &&
      !uri.search &&
      !uri.hash
    )
      return uri.toString();
  } catch {}
}

export function blueskyPostURIFromThread(value: unknown) {
  const thread = value as { post?: { uri?: unknown }; uri?: unknown } | null;
  return blueskyPostURI(thread?.post?.uri ?? thread?.uri);
}

export function blueskyPostWebURL(uri: string): string {
  const { host, rkey } = new AtUri(uri);
  return `https://bsky.app/profile/${host}/post/${rkey}`;
}
