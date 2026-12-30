import { expect, test } from "vitest";
import { matchesPublicationSegment } from "./matchesPublicationSegment";

const did = "did:plc:a";
const pub = {
  uri: `at://${did}/site.standard.publication/one`,
  name: "New name",
  identity_did: did,
};
const other = `at://${did}/site.standard.publication/two`;

test("accepts the rkey, the current name, and an old name resolving to it", () => {
  expect(matchesPublicationSegment(pub, did, "one", pub.uri)).toBe(true);
  expect(matchesPublicationSegment(pub, did, "New name", pub.uri)).toBe(true);
  expect(matchesPublicationSegment(pub, did, "Old name", pub.uri)).toBe(true);
});

test("rejects an old name another publication has taken since", () => {
  expect(matchesPublicationSegment(pub, did, "Old name", other)).toBe(false);
});

test("still accepts a current name two publications share", () => {
  expect(matchesPublicationSegment(pub, did, "New name", other)).toBe(true);
});

test("rejects segments that name nothing", () => {
  expect(matchesPublicationSegment(pub, did, "bogus", undefined)).toBe(false);
});

test("rejects another account's publication and publication-less posts", () => {
  expect(matchesPublicationSegment(pub, "did:plc:b", "one", pub.uri)).toBe(
    false,
  );
  expect(matchesPublicationSegment(null, did, "one", other)).toBe(false);
});
