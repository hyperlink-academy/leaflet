import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

const SESSION = "11111111-1111-4111-8111-111111111111";

let postAuthRedirect: (typeof import("src/postAuthRedirect"))["postAuthRedirect"];
let middleware: (typeof import("../middleware"))["default"];

beforeAll(async () => {
  vi.stubEnv("CROSS_SITE_AUTH_SECRET", "test-secret");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://leaflet.pub");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_API_URL", "http://supabase.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
  ({ postAuthRedirect } = await import("src/postAuthRedirect"));
  ({ default: middleware } = await import("../middleware"));
});

function redeem(handoffUrl: string, host = new URL(handoffUrl).host) {
  let url = new URL(handoffUrl);
  url.host = host;
  return middleware(new NextRequest(url, { headers: { host } }));
}

describe("cross-site session handoff", () => {
  it("delivers the session to the host it was issued for", async () => {
    let res = await redeem(
      await postAuthRedirect("https://blog.example/post?a=1", SESSION),
    );
    expect(res?.headers.get("location")).toBe("https://blog.example/post?a=1");
    expect(res?.cookies.get("external_auth_token")?.value).toBe(SESSION);
  });

  it.each(["leaflet.pub", "other.example", "sub.evil.example"])(
    "rejects a token issued for another host when replayed on %s",
    async (host) => {
      let res = await redeem(
        await postAuthRedirect("https://evil.example/", SESSION),
        host,
      );
      expect(res?.status).toBe(401);
      expect(res?.headers.get("set-cookie")).toBeNull();
    },
  );

  it("never sends the token over plain http", async () => {
    let url = await postAuthRedirect("http://blog.example/post", SESSION);
    expect(new URL(url).protocol).toBe("https:");
  });

  it("does not follow non-http redirects", async () => {
    expect(await postAuthRedirect("javascript:alert(1)", SESSION)).toBe(
      "https://leaflet.pub",
    );
  });
});
