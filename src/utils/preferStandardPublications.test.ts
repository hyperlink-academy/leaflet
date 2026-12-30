import { describe, expect, test, vi } from "vitest";
import {
  preferStandardPublications,
  standardPublicationLookup,
} from "./preferStandardPublications";

const legacy = {
  uri: "at://did:plc:a/pub.leaflet.publication/one",
  name: "Old name",
};
const standard = {
  uri: "at://did:plc:a/site.standard.publication/one",
  name: "New name",
};
const unmigrated = {
  uri: "at://did:plc:b/pub.leaflet.publication/two",
  name: "Unmigrated",
};
const fetchFrom = (rows: (typeof legacy)[]) =>
  vi.fn(async (uris: string[]) => ({
    data: rows.filter((row) => uris.includes(row.uri)),
  }));

describe("standardPublicationLookup", () => {
  test("swaps a legacy row for the migrated one, leaving the rest", async () => {
    const fetch = fetchFrom([standard]);
    const prefer = await standardPublicationLookup(
      [legacy, legacy, unmigrated, null],
      fetch,
    );
    expect(prefer(legacy)).toBe(standard);
    expect(prefer(unmigrated)).toBe(unmigrated);
    expect(prefer(standard)).toBe(standard);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toHaveLength(2);
  });

  test("doesn't query when nothing is legacy", async () => {
    const fetch = fetchFrom([standard]);
    const prefer = await standardPublicationLookup([standard, null], fetch);
    expect(prefer(standard)).toBe(standard);
    expect(fetch).not.toHaveBeenCalled();
  });

  test("keeps the legacy row when the lookup fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const prefer = await standardPublicationLookup([legacy], async () => ({
      data: null,
      error: { message: "down" },
    }));
    expect(prefer(legacy)).toBe(legacy);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

test("preferStandardPublications replaces only the embedded publication", async () => {
  const docs = [
    {
      uri: "doc1",
      documents_in_publications: [{ members_only: true, publications: legacy }],
    },
    { uri: "doc2", documents_in_publications: [] },
  ];
  expect(await preferStandardPublications(docs, fetchFrom([standard]))).toEqual(
    [
      {
        uri: "doc1",
        documents_in_publications: [
          { members_only: true, publications: standard },
        ],
      },
      { uri: "doc2", documents_in_publications: [] },
    ],
  );
});
