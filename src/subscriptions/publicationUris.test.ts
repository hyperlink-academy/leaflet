import { beforeEach, describe, expect, test, vi } from "vitest";

type Row = Record<string, unknown>;

// Just enough of PostgREST to hold publication_subscriptions to its two
// uniqueness constraints: (publication, identity) and uri.
const store = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  type Result = { data: Row[] | null; error: Row | null };
  const state = {
    tables: {} as Record<string, Row[]>,
    lookupError: null as { message: string } | null,
    failWrites: false,
  };
  const DUPLICATE = { message: "duplicate key", code: "23505" };
  function from(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "delete" | "update" = "select";
    let patch: Row = {};
    const rows = () => (state.tables[table] ??= []);
    const conflicts = (row: Row, self?: Row) =>
      table === "publication_subscriptions" &&
      rows().some(
        (r) =>
          r !== self &&
          (r.uri === row.uri ||
            (r.publication === row.publication && r.identity === row.identity)),
      );
    const run = (): Result => {
      const matches = rows().filter((r) => filters.every((f) => f(r)));
      if (op === "delete")
        state.tables[table] = rows().filter((r) => !matches.includes(r));
      if (op === "update") {
        if (matches.length > 0 && state.failWrites)
          return { data: null, error: { message: "write failed" } };
        if (matches.some((r) => conflicts({ ...r, ...patch }, r)))
          return { data: null, error: DUPLICATE };
        for (const r of matches) Object.assign(r, patch);
      }
      return { data: matches, error: null };
    };
    const write = (row: Row, upsert: boolean): Result => {
      if (state.failWrites)
        return { data: null, error: { message: "write failed" } };
      const same = upsert
        ? rows().find(
            (r) =>
              r.publication === row.publication && r.identity === row.identity,
          )
        : undefined;
      if (conflicts(row, same)) return { data: null, error: DUPLICATE };
      if (same) Object.assign(same, row);
      else rows().push({ ...row });
      return { data: null, error: null };
    };
    const query = {
      select: () => query,
      limit: () => query,
      delete: () => ((op = "delete"), query),
      update: (p: Row) => ((op = "update"), (patch = p), query),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), query),
      neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), query),
      in: (k: string, v: unknown[]) => (
        filters.push((r) => v.includes(r[k])), query
      ),
      maybeSingle: async () =>
        table === "publications" && state.lookupError
          ? { data: null, error: state.lookupError }
          : { data: run().data![0] ?? null, error: null },
      then: (resolve: (v: Result) => unknown) => resolve(run()),
      insert: async (row: Row) => write(row, false),
      upsert: async (row: Row) => write(row, true),
    };
    return query;
  }
  return { state, client: { from } };
});

const pds = vi.hoisted(() => ({
  create: vi.fn(),
  deleteStandard: vi.fn(async () => {}),
  deleteLegacy: vi.fn(async () => {}),
}));

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: store.client,
}));
vi.mock("src/atproto-oauth", () => ({
  restoreOAuthSession: async () => ({
    ok: true,
    value: { fetchHandler: () => {} },
  }),
}));
vi.mock("src/notifications", () => ({
  pingIdentityToUpdateNotification: async () => {},
}));
vi.mock("lexicons/api", () => ({
  AtpBaseClient: class {
    site = {
      standard: {
        graph: {
          subscription: { create: pds.create, delete: pds.deleteStandard },
        },
      },
    };
    pub = {
      leaflet: { graph: { subscription: { delete: pds.deleteLegacy } } },
    };
  },
}));

import {
  createAtprotoSubscription,
  deleteAtprotoSubscriptionForDid,
} from "./atproto";
import {
  indexSubscription,
  removeIndexedSubscription,
} from "./indexSubscription";
import { standardPublicationUri } from "src/utils/standardPublicationUri";

const READER = "did:plc:reader";
const LEGACY = "at://did:plc:owner/pub.leaflet.publication/3abc";
const STANDARD = "at://did:plc:owner/site.standard.publication/3abc";
const SUB = `at://${READER}/site.standard.graph.subscription/3sub`;

const subs = () => store.state.tables.publication_subscriptions as Row[];
const row = (publication: string, uri = SUB): Row => ({
  uri,
  identity: READER,
  publication,
  record: {},
});
const index = (publication: string, uri = SUB) =>
  indexSubscription(store.client as never, {
    uri,
    did: READER,
    publication,
    record: { publication },
  });

beforeEach(() => {
  store.state.lookupError = null;
  store.state.failWrites = false;
  store.state.tables = {
    publications: [{ uri: LEGACY }, { uri: STANDARD }],
    publication_subscriptions: [],
  };
  vi.clearAllMocks();
  pds.create.mockResolvedValue({ uri: SUB, cid: "cid" });
});

test("standardPublicationUri only rewrites publication uris", () => {
  expect(standardPublicationUri(LEGACY)).toBe(STANDARD);
  expect(standardPublicationUri(STANDARD)).toBe(STANDARD);
  const doc = "at://did:plc:owner/pub.leaflet.document/3abc";
  expect(standardPublicationUri(doc)).toBe(doc);
});

describe("subscribing", () => {
  test("a legacy uri is recorded as the migrated publication", async () => {
    await createAtprotoSubscription(READER, LEGACY);
    expect(pds.create.mock.calls[0][1]).toEqual({ publication: STANDARD });
    expect(subs()).toMatchObject([{ publication: STANDARD, uri: SUB }]);
  });

  test("an unmigrated publication keeps its legacy uri", async () => {
    store.state.tables.publications = [{ uri: LEGACY }];
    await createAtprotoSubscription(READER, LEGACY);
    expect(pds.create.mock.calls[0][1]).toEqual({ publication: LEGACY });
  });

  test("a legacy uri doesn't duplicate an existing subscription", async () => {
    store.state.tables.publication_subscriptions = [row(STANDARD)];
    const res = await createAtprotoSubscription(READER, LEGACY);
    expect(res).toEqual({ ok: true, value: null });
    expect(pds.create).not.toHaveBeenCalled();
  });

  test.each([
    ["the legacy row", [LEGACY]],
    ["rows under both uris", [LEGACY, STANDARD]],
  ])("%s counts as already subscribed", async (_, stored) => {
    store.state.tables.publication_subscriptions = stored.map((p, i) =>
      row(p, `${SUB}${i}`),
    );
    for (const uri of [LEGACY, STANDARD])
      expect(await createAtprotoSubscription(READER, uri)).toEqual({
        ok: true,
        value: null,
      });
    expect(pds.create).not.toHaveBeenCalled();
    expect(store.state.tables.notifications ?? []).toEqual([]);
  });

  test("a failed lookup writes nothing", async () => {
    store.state.lookupError = { message: "timeout" };
    await expect(createAtprotoSubscription(READER, LEGACY)).rejects.toThrow(
      "timeout",
    );
    expect(pds.create).not.toHaveBeenCalled();
  });
});

describe("unsubscribing", () => {
  test("a legacy uri removes the migrated subscription", async () => {
    store.state.tables.publication_subscriptions = [row(STANDARD)];
    expect(await deleteAtprotoSubscriptionForDid(READER, LEGACY)).toBe(SUB);
    expect(subs()).toEqual([]);
    expect(pds.deleteStandard).toHaveBeenCalledWith({
      repo: READER,
      rkey: "3sub",
    });
  });

  test("a migrated uri removes a subscription stored with the legacy one", async () => {
    store.state.tables.publication_subscriptions = [row(LEGACY)];
    expect(await deleteAtprotoSubscriptionForDid(READER, STANDARD)).toBe(SUB);
    expect(subs()).toEqual([]);
  });

  test("other publications are left alone", async () => {
    const other = row("at://did:plc:owner/site.standard.publication/3xyz");
    store.state.tables.publication_subscriptions = [other];
    expect(await deleteAtprotoSubscriptionForDid(READER, LEGACY)).toBeNull();
    expect(subs()).toEqual([other]);
  });
});

describe("indexing from the firehose", () => {
  test("a legacy uri is indexed as the migrated publication", async () => {
    await index(LEGACY);
    expect(subs()).toMatchObject([{ publication: STANDARD, uri: SUB }]);
  });

  test("a record repointed at the migrated publication replaces its row", async () => {
    store.state.tables.publication_subscriptions = [row(LEGACY)];
    await index(STANDARD);
    expect(subs()).toMatchObject([{ publication: STANDARD, uri: SUB }]);
  });

  test("a failed lookup leaves the existing row alone", async () => {
    store.state.tables.publication_subscriptions = [row(STANDARD)];
    store.state.lookupError = { message: "timeout" };
    await expect(index(LEGACY)).rejects.toThrow("timeout");
    expect(subs()).toEqual([row(STANDARD)]);
  });

  test("a failed move keeps the existing row", async () => {
    store.state.tables.publication_subscriptions = [row(LEGACY)];
    store.state.failWrites = true;
    await expect(index(STANDARD)).rejects.toThrow("write failed");
    expect(subs()).toEqual([row(LEGACY)]);
  });

  describe("two records for one publication", () => {
    const [OLD, NEW] = [SUB, `${SUB}2`];
    const orders = [
      ["legacy first", [LEGACY, OLD], [STANDARD, NEW]],
      ["migrated first", [STANDARD, NEW], [LEGACY, OLD]],
    ] as const;

    test.each(orders)("%s: both are remembered", async (_, a, b) => {
      await index(a[0], a[1]);
      await index(b[0], b[1]);
      expect(
        Object.fromEntries(subs().map((r) => [r.uri, r.publication])),
      ).toEqual({ [OLD]: LEGACY, [NEW]: STANDARD });
      await deleteAtprotoSubscriptionForDid(READER, STANDARD);
      expect(pds.deleteStandard).toHaveBeenCalledTimes(2);
      expect(subs()).toEqual([]);
    });

    test.each([
      [OLD, NEW],
      [NEW, OLD],
    ])("deleting %s leaves %s under the migrated uri", async (gone, left) => {
      await index(LEGACY, OLD);
      await index(STANDARD, NEW);
      await removeIndexedSubscription(store.client as never, gone);
      expect(subs()).toMatchObject([{ uri: left, publication: STANDARD }]);
      await removeIndexedSubscription(store.client as never, left);
      expect(subs()).toEqual([]);
    });

    test("a record and its migrated copy share a row", async () => {
      const original = SUB.replace("site.standard.graph", "pub.leaflet.graph");
      await index(LEGACY, original);
      await index(STANDARD, SUB);
      await index(LEGACY, original);
      expect(subs()).toMatchObject([{ uri: SUB, publication: STANDARD }]);
      await removeIndexedSubscription(store.client as never, original);
      expect(subs()).toHaveLength(1);
    });
  });
});
