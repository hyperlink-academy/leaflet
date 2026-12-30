import { expect, test } from "vitest";
import { matchesPublicationSegment } from "./matchesPublicationSegment";

const did = "did:plc:a";
const filed = {
  uri: `at://${did}/pub.leaflet.publication/one`,
  name: "Old name",
  identity_did: did,
};
const served = {
  uri: `at://${did}/site.standard.publication/one`,
  name: "New name",
  identity_did: did,
};
const other = `at://${did}/site.standard.publication/two`;

test("accepts the rkey and either name of a migrated publication", () => {
  for (const segment of ["one", "Old name", "New name"])
    expect(
      matchesPublicationSegment([served, filed], did, segment, undefined),
    ).toBe(true);
});

test("accepts a migrated post under an old name that resolves to its publication", () => {
  expect(
    matchesPublicationSegment([served, served], did, "Old name", served.uri),
  ).toBe(true);
});

test("rejects segments that name nothing or another publication", () => {
  expect(
    matchesPublicationSegment([served, filed], did, "anything", undefined),
  ).toBe(false);
  expect(matchesPublicationSegment([served, filed], did, "Other", other)).toBe(
    false,
  );
});

test("rejects another account's publication and publication-less posts", () => {
  expect(
    matchesPublicationSegment([served], "did:plc:b", "one", served.uri),
  ).toBe(false);
  expect(matchesPublicationSegment([null, undefined], did, "one", other)).toBe(
    false,
  );
});
