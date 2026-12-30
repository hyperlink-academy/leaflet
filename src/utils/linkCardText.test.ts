import { describe, expect, it } from "vitest";
import { linkCardChanges, normalizeLinkUrl } from "./linkCardText";

const current = {
  url: "https://example.com/post?utm_source=x",
  title: "Original",
  description: "About it",
};

describe("normalizeLinkUrl", () => {
  it("adds a protocol only when one is missing", () => {
    expect(normalizeLinkUrl(" example.com/a ")).toBe("https://example.com/a");
    expect(normalizeLinkUrl("http://example.com")).toBe("http://example.com");
    expect(normalizeLinkUrl("httpbin.org")).toBe("https://httpbin.org");
  });

  it("rejects blank and unparseable input", () => {
    expect(normalizeLinkUrl("")).toBeNull();
    expect(normalizeLinkUrl("not a url.")).toBeNull();
    expect(normalizeLinkUrl("javascript:alert(1.5)")).toBeNull();
  });
});

describe("linkCardChanges", () => {
  it("returns nothing when nothing was edited", () => {
    expect(linkCardChanges(current, {})).toEqual({});
    expect(linkCardChanges(current, { ...current })).toEqual({});
  });

  it("returns only the edited fields", () => {
    expect(linkCardChanges(current, { title: " Mine " })).toEqual({
      title: "Mine",
    });
    expect(linkCardChanges(current, { description: "  " })).toEqual({
      description: "",
    });
  });

  it("strips query params without touching the text", () => {
    expect(
      linkCardChanges(current, { url: "https://example.com/post" }),
    ).toEqual({ url: "https://example.com/post" });
  });

  it("falls back to the hostname for a blank title, using the new URL", () => {
    expect(linkCardChanges(current, { title: "" })).toEqual({
      title: "example.com",
    });
    expect(linkCardChanges(current, { title: "", url: "other.org" })).toEqual({
      title: "other.org",
      url: "https://other.org",
    });
  });

  it("moves an untouched hostname title along with the URL", () => {
    let untitled = { ...current, title: "example.com" };
    expect(linkCardChanges(untitled, { url: "https://other.org" })).toEqual({
      title: "other.org",
      url: "https://other.org",
    });
    expect(
      linkCardChanges(untitled, {
        title: "example.com",
        url: "https://other.org",
      }),
    ).toEqual({ url: "https://other.org" });
  });

  it("rejects an invalid URL but tolerates an existing unedited one", () => {
    expect(linkCardChanges(current, { url: "" })).toBeNull();
    let odd = { ...current, url: "mailto:a" };
    expect(linkCardChanges(odd, { url: "mailto:a", title: "T" })).toEqual({
      title: "T",
    });
  });
});
