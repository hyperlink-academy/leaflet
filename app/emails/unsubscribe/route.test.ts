import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

const fullUnsubscribe = vi.fn();
let row: Record<string, unknown> | null;

vi.mock("supabase/serverClient", () => ({
  supabaseServerClient: {
    from: () => {
      const read = {
        eq: () => read,
        maybeSingle: async () => ({ data: row, error: null }),
      };
      return { select: () => read };
    },
  },
}));
vi.mock("src/subscriptions/unsubscribe", () => ({ fullUnsubscribe }));
vi.mock("src/subscriptions/email", () => ({}));

const { GET, POST } = await import("./route");

const URL_WITH_TOKEN =
  "https://leaflet.pub/emails/unsubscribe?unsubscribe_token=t";
const post = (body?: string) =>
  POST(
    new NextRequest(URL_WITH_TOKEN, {
      method: "POST",
      body,
      headers: body
        ? { "Content-Type": "application/x-www-form-urlencoded" }
        : {},
    }),
  );

beforeEach(() => {
  row = {
    id: "row",
    email: "<a>@example.com",
    state: "confirmed",
    publication: "at://pub",
    identity_id: null,
    publications: null,
  };
  fullUnsubscribe.mockReset().mockResolvedValue({ ok: true, value: null });
});

test("opening the link only asks for confirmation", async () => {
  const res = await GET(new NextRequest(URL_WITH_TOKEN));
  const html = await res.text();
  expect(res.status).toBe(200);
  expect(html).toContain('<form method="post">');
  expect(html).toContain("&lt;a&gt;@example.com");
  expect(fullUnsubscribe).not.toHaveBeenCalled();
});

test("confirming unsubscribes and shows the result", async () => {
  const res = await post("confirm=1");
  expect(fullUnsubscribe).toHaveBeenCalledOnce();
  expect(await res.text()).toContain("have been stopped");
});

test.each(["List-Unsubscribe=One-Click", undefined])(
  "a one-click POST (%s) unsubscribes without a page",
  async (body) => {
    const res = await post(body);
    expect(fullUnsubscribe).toHaveBeenCalledOnce();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  },
);

test("an unknown token is a 404 either way", async () => {
  row = null;
  expect((await GET(new NextRequest(URL_WITH_TOKEN))).status).toBe(404);
  expect((await post("confirm=1")).status).toBe(404);
});
