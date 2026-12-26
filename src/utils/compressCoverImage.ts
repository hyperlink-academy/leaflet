import sharp from "sharp";

// The `maxSize` and `accept` of `coverImage` in site.standard.document; a PDS
// rejects a record whose cover blob exceeds either.
export const COVER_IMAGE_MAX_BYTES = 1_000_000;
const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

const ATTEMPTS = [
  { width: 2400, quality: 85 },
  { width: 2000, quality: 80 },
  { width: 1600, quality: 75 },
  { width: 1200, quality: 70 },
  { width: 800, quality: 60 },
];

// Returns the input untouched when it already fits the lexicon, otherwise a
// WebP re-encode stepped down in size and quality until it does.
export async function compressCoverImage(
  input: Buffer,
  mimeType: string,
): Promise<{ data: Buffer; mimeType: string }> {
  if (input.length <= COVER_IMAGE_MAX_BYTES && ACCEPTED_TYPES.has(mimeType))
    return { data: input, mimeType };

  for (const { width, quality } of ATTEMPTS) {
    const data = await sharp(input)
      .rotate()
      .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
    if (data.length <= COVER_IMAGE_MAX_BYTES)
      return { data, mimeType: "image/webp" };
  }
  throw new Error(
    `Cover image could not be compressed under ${COVER_IMAGE_MAX_BYTES} bytes`,
  );
}
