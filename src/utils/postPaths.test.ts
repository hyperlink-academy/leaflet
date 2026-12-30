import { describe, expect, test } from "vitest";
import {
  getDocumentPathURLs,
  getDocumentURL,
} from "src/utils/getPublicationURL";
import type { NormalizedPublication } from "src/utils/normalizeRecords";
import { postPathFromUrl } from "./postPaths";
import { getDocumentUrls, matchDocumentUrl } from "./quotePosition";

const did = "did:plc:abcdefghijklmnopqrstuvwx";
const uri = `at://${did}/site.standard.document/3lrqjk5meb22b`;
const site = `at://${did}/site.standard.publication/3lpub`;
const publication = {
  $type: "site.standard.publication",
  name: "Pub",
  url: "https://pub.example/",
} as NormalizedPublication;

test("a url's path drops the quote and any encoding", () => {
  expect(postPathFromUrl("/my-post")).toBe("/my-post");
  expect(postPathFromUrl("/my-post/l-quote/0_1-0_5")).toBe("/my-post");
  expect(postPathFromUrl("/blog/my-post/l-quote/0_1-0_5")).toBe(
    "/blog/my-post",
  );
  expect(postPathFromUrl("/caf%C3%A9")).toBe("/café");
  expect(postPathFromUrl("/100%")).toBe("/100%");
});

describe("a post's urls", () => {
  test("tolerate a stored path without its slash", () => {
    expect(getDocumentURL({ site, path: "about" }, uri, publication)).toBe(
      "https://pub.example/about",
    );
  });

  test("an ID-only post has one", () => {
    expect(
      getDocumentPathURLs({ site, path: "/3lrqjk5meb22b" }, uri, publication),
    ).toEqual(["https://pub.example/3lrqjk5meb22b"]);
  });

  test("include its ID and the paths it used to have", () => {
    expect(
      getDocumentPathURLs({ site, path: "/new" }, uri, publication, [
        "/old",
        "/new",
      ]),
    ).toEqual([
      "https://pub.example/new",
      "https://pub.example/3lrqjk5meb22b",
      "https://pub.example/old",
    ]);
  });

  test("quotes made before a rename still match", () => {
    const doc = { site, path: "/new", title: "t" } as Parameters<
      typeof getDocumentUrls
    >[0];
    const urls = getDocumentUrls(doc, uri, publication, ["/old"]);
    for (const path of ["new", "old", "3lrqjk5meb22b"])
      expect(
        matchDocumentUrl(`https://pub.example/${path}/l-quote/0_1-0_5`, urls)
          ?.quotePosition,
      ).toBeTruthy();
    expect(matchDocumentUrl("https://pub.example/other", urls)).toBeNull();
  });
});
