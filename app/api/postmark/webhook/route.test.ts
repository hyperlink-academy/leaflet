import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

const update = vi.fn();

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: () => ({
      select: () => ({
        eq: async () => ({
          data: [{ id: "row", state: "confirmed", publication: "at://pub" }],
        }),
      }),
      update: (value: unknown) => {
        update(value);
        return { in: async () => ({ error: null }) };
      },
      insert: async () => ({ error: null }),
    }),
  },
}));

import { POST } from "./route";

const send = (body: Record<string, unknown>) =>
  POST(
    new NextRequest("https://leaflet.pub/api/postmark/webhook", {
      method: "POST",
      headers: { authorization: `Basic ${btoa("postmark:secret")}` },
      body: JSON.stringify({
        RecordType: "SubscriptionChange",
        Recipient: "a@example.com",
        ...body,
      }),
    }),
  );

beforeEach(() => {
  vi.stubEnv("POSTMARK_WEBHOOK_SECRET", "secret");
  update.mockClear();
});

test("a reactivation leaves subscribers alone", async () => {
  await send({ SuppressSending: false, SuppressionReason: null });
  expect(update).not.toHaveBeenCalled();
});

test("a suppression unsubscribes them", async () => {
  await send({ SuppressSending: true, SuppressionReason: "HardBounce" });
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ state: "unsubscribed" }),
  );
});
