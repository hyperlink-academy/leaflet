import { beforeEach, expect, test, vi } from "vitest";

let existing: { id: string; state: string } | null = null;
let readError: { message: string } | null = null;
const upsert = vi.fn();
const insert = vi.fn();

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: () => {
      let read = {
        eq: () => read,
        maybeSingle: async () => ({ data: existing, error: readError }),
      };
      return {
        select: () => read,
        upsert: (row: unknown) => {
          upsert(row);
          return {
            select: () => ({
              single: async () => ({ data: { id: "row" }, error: null }),
            }),
          };
        },
        insert: async (rows: unknown) => {
          insert(rows);
          return { error: null };
        },
      };
    },
  },
}));
vi.mock("src/subscriptions/atproto", () => ({}));
vi.mock("app/api/oauth/[route]/afterSignInActions", () => ({}));
vi.mock("src/utils/postmarkSuppressions", () => ({}));
vi.mock("src/emailPosts/onSubscribe", () => ({}));
vi.mock("src/activeUserAnalytics", () => ({}));

import { upsertSubscriber } from "./email";

const request = (state: "pending" | "confirmed") =>
  upsertSubscriber({
    publicationUri: "at://pub",
    email: "a@example.com",
    identityId: null,
    state,
    event: state === "pending" ? "confirmation_sent" : "confirmed",
  });

beforeEach(() => {
  existing = null;
  readError = null;
  upsert.mockClear();
  insert.mockClear();
});

test("requesting a code leaves a confirmed subscriber untouched", async () => {
  existing = { id: "row", state: "confirmed" };
  expect(await request("pending")).toEqual({ ok: true, value: { id: "row" } });
  expect(upsert).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

test("a failed read doesn't fall through to the upsert", async () => {
  readError = { message: "timeout" };
  expect((await request("pending")).ok).toBe(false);
  expect(upsert).not.toHaveBeenCalled();
});

test.each([null, "pending", "unsubscribed"])(
  "requesting a code sets a %s subscriber to pending",
  async (state) => {
    existing = state ? { id: "row", state } : null;
    expect((await request("pending")).ok).toBe(true);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ state: "pending" }),
    );
  },
);

test("confirmed writes still go through", async () => {
  existing = { id: "row", state: "confirmed" };
  await request("confirmed");
  expect(upsert).toHaveBeenCalledOnce();
});
