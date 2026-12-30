import { expect, test } from "vitest";
import { sameOriginRedirect } from "./sameOriginRedirect";

const ORIGIN = "https://leaflet.pub";

test.each([
  [null, "https://leaflet.pub/"],
  ["/home", "https://leaflet.pub/home"],
  [
    "https://leaflet.pub/settings?tab=pro#top",
    "https://leaflet.pub/settings?tab=pro#top",
  ],
  ["https://evil.example/login", "https://leaflet.pub/login"],
  ["//evil.example/login", "https://leaflet.pub/login"],
  ["javascript:alert(1)", "https://leaflet.pub/"],
  ["https://[bad", "https://leaflet.pub/"],
])("%s stays on our origin", (returnUrl, expected) => {
  expect(sameOriginRedirect(returnUrl, ORIGIN).toString()).toBe(expected);
});

test.each([
  "https://x.example//evil.example",
  "/\\evil.example",
  "/.//evil.example",
])("%s can't smuggle a host through the path", (returnUrl) => {
  const url = sameOriginRedirect(returnUrl, ORIGIN);
  expect(url.origin).toBe(ORIGIN);
  expect(new URL(url.toString()).origin).toBe(ORIGIN);
});
