export type PublishedPostsSort = "newest" | "oldest" | "title";

type SearchablePost = {
  uri: string;
  record: { title?: string; description?: string; publishedAt?: string };
};

const titleOf = (post: SearchablePost) => post.record.title || "Untitled";

function timeOf(post: SearchablePost): number | null {
  const time = Date.parse(post.record.publishedAt ?? "");
  return Number.isNaN(time) ? null : time;
}

const compareUri = (a: SearchablePost, b: SearchablePost) =>
  a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0;

// Undated posts go last in both directions.
function compareDates(
  a: SearchablePost,
  b: SearchablePost,
  direction: 1 | -1,
): number {
  const at = timeOf(a);
  const bt = timeOf(b);
  if (at === bt) return 0;
  if (at === null) return 1;
  if (bt === null) return -1;
  return (at - bt) * direction;
}

export function searchPublishedPosts<T extends SearchablePost>(
  posts: T[],
  { query, sort }: { query: string; sort: PublishedPostsSort },
): T[] {
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? posts.filter((post) =>
        [titleOf(post), post.record.description ?? ""].some((field) =>
          field.toLowerCase().includes(needle),
        ),
      )
    : [...posts];

  return matches.sort((a, b) => {
    if (sort === "title")
      return (
        titleOf(a).localeCompare(titleOf(b), undefined, {
          sensitivity: "base",
        }) ||
        compareDates(a, b, -1) ||
        compareUri(a, b)
      );
    return compareDates(a, b, sort === "oldest" ? 1 : -1) || compareUri(a, b);
  });
}
