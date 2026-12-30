import { beforeEach, describe, expect, test, vi } from "vitest";

type Row = Record<string, unknown>;

// Just enough of PostgREST to hold publication_subscriptions to its two
// uniqueness constraints: (publication, identity) and uri.
const store = vi.hoisted(() => {
  const state = {
    tables: {} as Record<string, Record<string, unknown>[]>,
    lookupError: null as { message: string } | null,
  };
  function from(table: string) {
    const filters: ((r: Record<string, unknown>) => boolean)[] = [];
    let remove = false;
    const run = () => {
      const all = (state.tables[table] ??= []);
      const matches = (r: Record<string, unknown>) =>
        filters.every((f) => f(r));
      const data = all.filter(matches);
      if (remove) state.tables[table] = all.filter((r) => !matches(r));
      return { data, error: null };
    };
    const write = (row: Record<string, unknown>, upsert: boolean) => {
      const all = (state.tables[table] ??= []);
      const same = all.find(
        (r) =>
          table === "publication_subscriptions" &&
          r.publication === row.publication &&
          r.identity === row.identity,
      );
      const uriTaken = all.some((r) => r !== same && r.uri === row.uri);
      if (uriTaken || (same && !upsert))
        return { data: null, error: { message: "duplicate key" } };
      if (same) Object.assign(same, row);
      else all.push({ ...row });
      return { data: null, error: null };
    };
    const query = {
      select: () => query,
      delete: () => ((remove = true), query),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), query),
      neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), query),
      in: (k: string, v: unknown[]) => (
        filters.push((r) => v.includes(r[k])), query
      ),
      maybeSingle: async () =>
        table === "publications" && state.lookupError
          ? { data: null, error: state.lookupError }
          : { data: run().data[0] ?? null, error: null },
      then: (resolve: (v: unknown) => unknown) => resolve(run()),
      insert: async (row: Record<string, unknown>) => write(row, false),
      upsert: async (row: Record<string, unknown>) => write(row, true),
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
import { indexSubscription } from "./indexSubscription";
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
});
