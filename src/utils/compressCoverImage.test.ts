import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  compressCoverImage,
  COVER_IMAGE_MAX_BYTES,
} from "./compressCoverImage";

function noise(width: number, height: number) {
  const raw = Buffer.alloc(width * height * 3);
  let seed = 1;
  for (let i = 0; i < raw.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    raw[i] = seed >>> 24;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } });
}

describe("compressCoverImage", () => {
  it("passes through an image already within the limit", async () => {
    const input = await noise(200, 100).jpeg().toBuffer();
    const out = await compressCoverImage(input, "image/jpeg");
    expect(out.data).toBe(input);
    expect(out.mimeType).toBe("image/jpeg");
  });

  it("re-encodes an oversized image to a WebP within the limit", async () => {
    const input = await noise(3000, 2000).png().toBuffer();
    expect(input.length).toBeGreaterThan(COVER_IMAGE_MAX_BYTES);
    const out = await compressCoverImage(input, "image/png");
    expect(out.mimeType).toBe("image/webp");
    expect(out.data.length).toBeLessThanOrEqual(COVER_IMAGE_MAX_BYTES);
    const { width, height } = await sharp(out.data).metadata();
    expect(width! / height!).toBeCloseTo(1.5, 1);
  });

  it("converts a small image in a type the lexicon doesn't accept", async () => {
    const input = await noise(200, 100).gif().toBuffer();
    const out = await compressCoverImage(input, "image/gif");
    expect(out.mimeType).toBe("image/webp");
  });
});
