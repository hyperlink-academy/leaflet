import { AtpBaseClient } from "lexicons/api";
import sharp from "sharp";
import { describe, expect, test } from "vitest";
import { imageMimeType } from "./imageMimeType";

const pixel = sharp({
  create: { width: 2, height: 2, channels: 3, background: "red" },
});
const untyped = (bytes: Buffer) => new Blob([new Uint8Array(bytes)]);

describe("imageMimeType", () => {
  test("keeps a type the response declared", async () => {
    expect(await imageMimeType(new Blob(["x"], { type: "image/gif" }))).toBe(
      "image/gif",
    );
  });

  test.each(["png", "jpeg", "webp", "gif", "avif"] as const)(
    "reads %s from the bytes when no type was declared",
    async (format) => {
      const bytes = await pixel.clone().toFormat(format).toBuffer();
      expect(await imageMimeType(untyped(bytes))).toBe(`image/${format}`);
    },
  );

  test("falls back to a non-empty type for unreadable bytes", async () => {
    expect(await imageMimeType(untyped(Buffer.from("nope")))).toBe(
      "application/octet-stream",
    );
  });

  test("an untyped image reaches uploadBlob with its body", async () => {
    let sent: { type: string | null; size: number } | undefined;
    const agent = new AtpBaseClient(async (_url, init) => {
      const request = new Request("https://pds.example/", init);
      sent = {
        type: request.headers.get("content-type"),
        size: (await request.arrayBuffer()).byteLength,
      };
      return Response.json({ blob: {} });
    });
    const bytes = await pixel.clone().png().toBuffer();
    const image = untyped(bytes);
    await agent.com.atproto.repo
      .uploadBlob(image, {
        headers: { "Content-Type": await imageMimeType(image) },
      })
      // The stub's response isn't a valid blob; only the request matters.
      .catch(() => {});
    expect(sent).toEqual({ type: "image/png", size: bytes.length });
  });
});
