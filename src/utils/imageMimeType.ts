import sharp from "sharp";

// The Content-Type to upload a fetched image to a PDS with. A response without
// a Content-Type header gives a blob whose type is "", and the xrpc client
// silently sends an empty body when that header is empty. The type is read
// from the bytes rather than defaulted because the lexicons only accept
// `image/*` blobs.
export async function imageMimeType(image: Blob): Promise<string> {
  if (image.type && image.type !== "application/octet-stream")
    return image.type;
  try {
    const { format, compression } = await sharp(
      Buffer.from(await image.arrayBuffer()),
    ).metadata();
    if (format === "svg") return "image/svg+xml";
    if (format === "heif")
      return compression === "av1" ? "image/avif" : "image/heic";
    if (format) return `image/${format}`;
  } catch {}
  return "application/octet-stream";
}
