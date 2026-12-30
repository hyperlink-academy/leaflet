import { describe, expect, test } from "vitest";
import {
  legacyPublicationRefs,
  planLinkRepairs,
  relinkRecord,
  splitUnsubscribed,
} from "./plan";

const LEGACY = "at://did:plc:owner/pub.leaflet.publication/3abc";
const STANDARD = "at://did:plc:owner/site.standard.publication/3abc";
const UNMIGRATED = "at://did:plc:other/pub.leaflet.publication/3xyz";
const migrated = new Set([LEGACY]);

const sub = (rkey: string, publication: string) => ({
  uri: `at://did:plc:me/site.standard.graph.subscription/${rkey}`,
  value: { $type: "site.standard.graph.subscription", publication },
});

describe("planning", () => {
  test("only links to migrated publications are repaired", () => {
    const records = [
      sub("1", LEGACY),
      sub("2", UNMIGRATED),
      sub("3", "at://did:plc:z/site.standard.publication/3z"),
    ];
    expect(legacyPublicationRefs(records)).toEqual([LEGACY, UNMIGRATED]);
    expect(planLinkRepairs(records, migrated)).toEqual([
      { action: "update", uri: records[0].uri, links: { [LEGACY]: STANDARD } },
    ]);
  });

  test("a stale subscription is deleted when a correct one exists", () => {
    const [stale, correct] = [sub("1", LEGACY), sub("2", STANDARD)];
    expect(planLinkRepairs([stale, correct], migrated)).toEqual([
      {
        action: "delete",
        uri: stale.uri,
        legacy: LEGACY,
        publication: STANDARD,
        keep: correct.uri,
      },
    ]);
  });

  test("of several stale subscriptions the oldest is kept", () => {
    const [older, newer] = [sub("1", LEGACY), sub("2", LEGACY)];
    expect(planLinkRepairs([newer, older], migrated)).toEqual([
      { action: "update", uri: older.uri, links: { [LEGACY]: STANDARD } },
      {
        action: "delete",
        uri: newer.uri,
        legacy: LEGACY,
        publication: STANDARD,
        keep: older.uri,
      },
    ]);
  });

  test("standalone posts and malformed records are ignored", () => {
    const doc = "at://did:plc:owner/site.standard.document/3doc";
    expect(
      planLinkRepairs(
        [
          { uri: doc, value: { site: "https://leaflet.pub/p/did:plc:owner" } },
          { uri: `${doc}2`, value: {} },
          { uri: sub("9", "").uri, value: { publication: 5 } },
        ],
        migrated,
      ),
    ).toEqual([]);
  });
});

describe("relinking", () => {
  const links = { [LEGACY]: STANDARD };

  test("a post keeps everything but its site", () => {
    const value = { site: LEGACY, title: "Hi", content: { blobPages: {} } };
    const uri = "at://did:plc:owner/site.standard.document/3doc";
    expect(relinkRecord({ uri, value }, links)).toEqual({
      ...value,
      site: STANDARD,
    });
  });

  test("recommendations keep their order without duplicates", () => {
    const own = "at://did:plc:me/site.standard.publication/3me";
    const uri = "at://did:plc:me/pub.leaflet.graph.recommendations/3me";
    const value = {
      publication: own,
      recommendations: [LEGACY, UNMIGRATED, STANDARD],
    };
    expect(relinkRecord({ uri, value }, links)).toEqual({
      publication: own,
      recommendations: [STANDARD, UNMIGRATED],
    });
  });

  test("a record edited since the plan is left alone", () => {
    expect(relinkRecord(sub("1", UNMIGRATED), links)).toBeNull();
  });
});

test("subscriptions we have no row for are left out", () => {
  const document = {
    uri: "at://did:plc:owner/site.standard.document/1",
    value: { site: LEGACY },
  };
  const planned = planLinkRepairs(
    [sub("1", LEGACY), sub("2", LEGACY), document],
    migrated,
  );
  expect(splitUnsubscribed(planned, new Set([STANDARD]))).toEqual({
    repairs: planned,
    notSubscribed: [],
  });
  const { repairs, notSubscribed } = splitUnsubscribed(planned, new Set());
  expect(repairs.map((r) => r.uri)).toEqual([document.uri]);
  expect(notSubscribed).toHaveLength(2);
});

test("posts and recommendations for someone else's publication are left out", () => {
  const me = "at://did:plc:me";
  const foreign = [
    { uri: `${me}/site.standard.document/1`, value: { site: LEGACY } },
    {
      uri: `${me}/pub.leaflet.graph.recommendations/1`,
      value: { publication: LEGACY, recommendations: [] },
    },
  ];
  expect(planLinkRepairs(foreign, migrated)).toEqual([]);
});
