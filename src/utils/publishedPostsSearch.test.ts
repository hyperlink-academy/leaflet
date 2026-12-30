import { expect, test } from "vitest";
import {
  searchPublishedPosts,
  type PublishedPostsSort,
} from "./publishedPostsSearch";

const post = (
  uri: string,
  title?: string,
  publishedAt?: string,
  description?: string,
) => ({ uri, record: { title, publishedAt, description } });

const posts = [
  post("a", "banana", "2026-02-01T00:00:00Z", "About Fruit"),
  post("b", "Apple", "2026-03-01T00:00:00Z"),
  post("c", undefined, undefined),
  post("d", "cherry", "not a date"),
  post("e", "apple", "2026-01-01T00:00:00Z"),
  post("f", "Date", "2026-02-01T00:00:00Z"),
];

const uris = (query: string, sort: PublishedPostsSort = "newest") =>
  searchPublishedPosts(posts, { query, sort }).map((p) => p.uri);

test("matches title or description, ignoring case and outer whitespace", () => {
  expect(uris("  FRUIT ")).toEqual(["a"]);
  expect(uris("an")).toEqual(["a"]);
  expect(uris("untitled")).toEqual(["c"]);
  expect(uris("banana about")).toEqual([]);
  expect(uris("   ")).toHaveLength(posts.length);
});

test("orders by date with undated posts last and ties by uri", () => {
  expect(uris("")).toEqual(["b", "a", "f", "e", "c", "d"]);
  expect(uris("", "oldest")).toEqual(["e", "a", "f", "b", "c", "d"]);
});

test("orders by title ignoring case, newest first among equals", () => {
  expect(uris("", "title")).toEqual(["b", "e", "a", "d", "f", "c"]);
});

test("does not mutate the source array", () => {
  const before = posts.map((p) => p.uri);
  searchPublishedPosts(posts, { query: "", sort: "title" });
  expect(posts.map((p) => p.uri)).toEqual(before);
});
