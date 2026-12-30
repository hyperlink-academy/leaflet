import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { applyLinkRepair } from "src/publicationLinkRepair/apply";
import { readRepairableRecords } from "src/publicationLinkRepair/pds";
import {
  addPendingLinkRepair,
  clearPendingLinkRepair,
} from "src/utils/identityMetadata";
import { restoreOAuthSession } from "src/atproto-oauth";
import {
  repair_publication_links,
  repair_publication_links_batch,
} from "./repair_publication_links";

const legacy = (rkey: string) =>
  `at://did:plc:o/pub.leaflet.publication/${rkey}`;
const standard = (rkey: string) =>
  `at://did:plc:o/site.standard.publication/${rkey}`;

vi.mock("supabase/pool", () => ({ pool: {} }));
vi.mock("src/atproto-oauth", () => ({ restoreOAuthSession: vi.fn() }));
vi.mock("src/identity", () => ({
  idResolver: {
    did: { resolveAtprotoData: async () => ({ pds: "https://pds.test" }) },
  },
}));
vi.mock("src/utils/revalidatePublication", () => ({
  revalidateDocumentPaths: vi.fn(),
}));
vi.mock("src/utils/identityMetadata", () => ({
  addPendingLinkRepair: vi.fn(async () => true),
  clearPendingLinkRepair: vi.fn(async () => true),
}));
vi.mock("src/publicationLinkRepair/apply", () => ({
  applyLinkRepair: vi.fn(),
}));
vi.mock("src/publicationLinkRepair/pds", () => ({
  readRepairableRecords: vi.fn(),
}));
vi.mock("src/publicationLinkRepair/lookup", () => ({
  findMigrated: async (uris: string[]) => new Set(uris),
  findSubscribedPublications: async () =>
    new Set([standard("a"), standard("b")]),
}));

const step = {
  run: (_: string, fn: () => unknown) => fn(),
  invoke: vi.fn(),
};
const call = (fn: unknown, data: object) =>
  (fn as { fn: (ctx: object) => Promise<any> }).fn({ event: { data }, step });
const repair = (data: object = {}) =>
  call(repair_publication_links, { did: "did:plc:me", ...data });

beforeEach(() => {
  vi.mocked(readRepairableRecords).mockResolvedValue(
    ["a", "b"].map((rkey) => ({
      uri: `at://did:plc:me/site.standard.graph.subscription/${rkey}`,
      value: { publication: legacy(rkey) },
    })),
  );
  vi.mocked(restoreOAuthSession).mockResolvedValue({
    ok: true,
    value: { fetchHandler: () => {} },
  } as never);
  vi.mocked(applyLinkRepair).mockResolvedValue("repaired");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

test.each([undefined, "", "off", "true"])(
  "automatic events do nothing when the switch is %s",
  async (value) => {
    vi.stubEnv("PUBLICATION_LINK_AUTO_REPAIR", value);
    const data = { automatic: true, dryRun: false };
    expect((await repair(data)).status).toBe("auto_repair_off");
    const batch = await call(repair_publication_links_batch, {
      dids: ["did:plc:me"],
      ...data,
    });
    expect(batch.status).toBe("auto_repair_off");
    expect(readRepairableRecords).not.toHaveBeenCalled();
    expect(applyLinkRepair).not.toHaveBeenCalled();
    expect(step.invoke).not.toHaveBeenCalled();
  },
);

test("writes only when dryRun is explicitly false", async () => {
  expect((await repair()).repairs).toHaveLength(2);
  expect(applyLinkRepair).not.toHaveBeenCalled();
  expect((await repair({ dryRun: false })).outcomes).toEqual({ repaired: 2 });
  expect(clearPendingLinkRepair).toHaveBeenCalled();
});

test("touches only the publications it was given", async () => {
  vi.stubEnv("PUBLICATION_LINK_AUTO_REPAIR", "on");
  await repair({ dryRun: false, automatic: true, publications: [legacy("b")] });
  expect(vi.mocked(applyLinkRepair).mock.calls.map(([, r]) => r.uri)).toEqual([
    "at://did:plc:me/site.standard.graph.subscription/b",
  ]);
});

test("one failure fails the run after the rest are tried", async () => {
  vi.mocked(applyLinkRepair).mockRejectedValueOnce(new Error("PDS down"));
  await expect(repair({ dryRun: false })).rejects.toThrow(/1 of 2.*PDS down/);
  expect(applyLinkRepair).toHaveBeenCalledTimes(2);
  expect(clearPendingLinkRepair).not.toHaveBeenCalled();
});

test("a signed-out account is left for its next sign-in", async () => {
  vi.mocked(restoreOAuthSession).mockResolvedValue({ ok: false } as never);
  expect((await repair({ dryRun: false })).status).toBe("needs_sign_in");
  expect(addPendingLinkRepair).toHaveBeenCalled();
  vi.mocked(addPendingLinkRepair).mockResolvedValueOnce(false);
  expect((await repair({ dryRun: false })).status).toBe("no_identity");
});

test("a failure isn't hidden by a sign-in that's needed later", async () => {
  vi.mocked(applyLinkRepair).mockRejectedValueOnce(new Error("PDS down"));
  vi.mocked(restoreOAuthSession)
    .mockResolvedValueOnce({
      ok: true,
      value: { fetchHandler: () => {} },
    } as never)
    .mockResolvedValue({ ok: false } as never);
  await expect(repair({ dryRun: false })).rejects.toThrow(
    /1 of 2.*needs to sign in.*PDS down/,
  );
  expect(addPendingLinkRepair).toHaveBeenCalled();
});

test("a batch reports each account, failures included", async () => {
  step.invoke
    .mockResolvedValueOnce({ status: "done", outcomes: { repaired: 2 } })
    .mockRejectedValueOnce(new Error("1 of 2 repairs failed"));
  const result = await call(repair_publication_links_batch, {
    dids: ["did:plc:a", "did:plc:b", "did:plc:a"],
    dryRun: false,
  });
  expect(result.totals).toEqual({
    "accounts done": 1,
    "accounts failed": 1,
    repaired: 2,
  });
  expect(Object.keys(result.accounts)).toEqual(["did:plc:a", "did:plc:b"]);
});
