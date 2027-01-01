import { parseColor } from "@react-stately/color";
import type { BlobRef } from "@atproto/lexicon";
import {
  AtpBaseClient,
  PubLeafletPollDefinition,
  PubLeafletPublication,
} from "lexicons/api";
import { Json } from "supabase/database.types";
import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { scanIndexLocal } from "src/replicache/utils";
import { Lock } from "src/utils/lock";
import { supabaseServerClient } from "supabase/serverClient";
import {
  ColorToRGB,
  ColorToRGBA,
} from "components/ThemeManager/colorToLexicons";
import { darkThemeFromFacts } from "components/ThemeManager/darkThemeFromFacts";
import { themeDarkToLexicon } from "components/ThemeManager/themeColors";
import type { ProcessBlocksToPagesHooks } from "src/utils/factsToPagesRecord";
import type { GatedImageStore } from "src/utils/gatedDocumentImages";
import { ResponseType, XRPCError } from "@atproto/xrpc";

// An image the PDS wouldn't take. The message is written for the author.
export class PublishImageError extends Error {
  constructor(bytes: number, cause: unknown) {
    const size = `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    // Status Unknown is a transport failure: the PDS said nothing worth
    // quoting.
    const reason =
      cause instanceof XRPCError && cause.status !== ResponseType.Unknown
        ? ` (${cause.status} ${cause.error}: ${cause.message})`
        : "";
    super(
      `Your PDS didn't accept one of this post's images (${size})${reason}. Please try again, or swap it for a smaller file!`,
      { cause },
    );
    this.name = "PublishImageError";
  }
}

export const IMAGE_FETCH_TIMEOUT_MS = 30_000;
export const BLOB_UPLOAD_TIMEOUT_MS = 60_000;
const SLOW_IMAGE_MS = 10_000;

export function errorText(e: unknown) {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

export function makePublishUploadHooks(
  agent: AtpBaseClient,
  did: string,
  opts?: {
    // Set for publication posts, whose members-only region is stripped from
    // the PDS copy of the record (truncateDocumentRecordForPDS). Uploading
    // those images to the PDS would make them public and, being unreferenced
    // by the truncated record, subject to PDS blob garbage collection — so
    // they're copied into publish-owned Supabase storage instead and carried
    // as a synthetic $link blobref (blobRefToSrc passes http(s) links
    // through).
    gatedImages?: GatedImageStore;
  },
): ProcessBlocksToPagesHooks {
  const uploadLock = new Lock();
  let failure: Error | undefined;
  return {
    uploadImage: async (
      src: string,
      { membersOnly }: { membersOnly: boolean },
    ) => {
      if (opts?.gatedImages && membersOnly) {
        // Fall back to the draft URL if the copy fails — an image tied to the
        // draft asset's lifetime beats a dropped block.
        const url = (await opts.gatedImages.ensureImage(src)) ?? src;
        return {
          $type: "blob",
          ref: { $link: url },
          mimeType: "image/*",
          size: 0,
        } as unknown as BlobRef;
      }
      // Blocks are converted concurrently, so the fetch sits inside the lock
      // too: one image's bytes in memory at a time, however many the post has.
      return uploadLock.withLock(async () => {
        // The publish is already lost, and each upload still queued would
        // otherwise run to completion after the author has their answer.
        if (failure) throw failure;
        // Neither call has a deadline of its own, so a stalled connection
        // would otherwise hold the publish until the function is killed,
        // with nothing logged to say which step it was stuck on.
        const started = Date.now();
        const step = (name: string, extra?: object) => ({
          step: name,
          src,
          did,
          elapsedMs: Date.now() - started,
          ...extra,
        });
        let binary: Blob;
        try {
          const data = await fetch(src, {
            signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
          });
          if (data.status !== 200) {
            console.error("[publish] image fetch failed", src, data.status);
            return;
          }
          binary = await data.blob();
        } catch (e) {
          console.error(
            "[publish] image step failed",
            step("fetch", { error: errorText(e) }),
          );
          failure = new Error(
            `Couldn't download one of this post's images to publish it (${errorText(e)}). Please try again!`,
            { cause: e },
          );
          throw failure;
        }
        const fetchedAt = Date.now();
        try {
          const blob = await agent.com.atproto.repo.uploadBlob(binary, {
            headers: { "Content-Type": binary.type },
            signal: AbortSignal.timeout(BLOB_UPLOAD_TIMEOUT_MS),
          });
          if (Date.now() - started > SLOW_IMAGE_MS)
            console.warn(
              "[publish] slow image",
              step("done", {
                bytes: binary.size,
                fetchMs: fetchedAt - started,
                uploadMs: Date.now() - fetchedAt,
              }),
            );
          return blob.data.blob;
        } catch (e) {
          console.error(
            "[publish] image step failed",
            step("uploadBlob", {
              bytes: binary.size,
              fetchMs: fetchedAt - started,
              error: errorText(e),
            }),
          );
          failure = new PublishImageError(binary.size, e);
          throw failure;
        }
      });
    },
    uploadPoll: async (
      entityId: string,
      record: PubLeafletPollDefinition.Record,
    ) => {
      // Use the entity id as the rkey so the editor can associate the poll
      // definition with the in-document poll block.
      const { data: pollResult } = await agent.com.atproto.repo.putRecord({
        rkey: entityId,
        repo: did,
        collection: record.$type,
        record,
        validate: false,
      });
      await supabaseServerClient.from("atp_poll_records").upsert({
        uri: pollResult.uri,
        cid: pollResult.cid,
        record: record as Json,
      });
      return { uri: pollResult.uri, cid: pollResult.cid };
    },
  };
}

// Turn the theme/* facts on a leaflet root into a record theme, uploading the
// background image to the PDS if there is one.
export async function extractThemeFromFacts(
  facts: Fact<Attribute>[],
  root_entity: string,
  agent: AtpBaseClient,
): Promise<PubLeafletPublication.Theme> {
  const scan = scanIndexLocal(facts);
  const color = (
    attribute:
      | "theme/page-background"
      | "theme/card-background"
      | "theme/primary"
      | "theme/accent-background"
      | "theme/accent-text",
  ) => {
    const value = scan.eav(root_entity, attribute)?.[0]?.data.value;
    return value ? parseColor(`hsba(${value})`) : undefined;
  };

  const pageBackground = color("theme/page-background");
  const cardBackground = color("theme/card-background");
  const primary = color("theme/primary");
  const accentBackground = color("theme/accent-background");
  const accentText = color("theme/accent-text");
  const dark = darkThemeFromFacts(scan, root_entity);
  const showPageBackground = !scan.eav(
    root_entity,
    "theme/card-border-hidden",
  )[0]?.data.value;
  const backgroundImage = scan.eav(root_entity, "theme/background-image")[0];
  const backgroundImageRepeat = scan.eav(
    root_entity,
    "theme/background-image-repeat",
  )[0];
  const wordmarkImage = scan.eav(root_entity, "theme/wordmark-image")[0];
  const wordmarkWidth = scan.eav(root_entity, "theme/wordmark-width")[0];
  const pageWidth = scan.eav(root_entity, "theme/page-width")[0];
  const headingFont = scan.eav(root_entity, "theme/heading-font")[0];
  const bodyFont = scan.eav(root_entity, "theme/body-font")[0];

  const theme: PubLeafletPublication.Theme = {
    $type: "pub.leaflet.publication#theme",
    showPageBackground,
  };
  if (pageWidth) theme.pageWidth = pageWidth.data.value;
  if (pageBackground) theme.backgroundColor = ColorToRGBA(pageBackground);
  if (cardBackground) theme.pageBackground = ColorToRGBA(cardBackground);
  if (primary) theme.primary = ColorToRGB(primary);
  if (accentBackground) theme.accentBackground = ColorToRGB(accentBackground);
  if (accentText) theme.accentText = ColorToRGB(accentText);
  if (dark)
    theme.dark = {
      $type: "pub.leaflet.publication#darkTheme",
      ...themeDarkToLexicon(dark),
    };
  if (headingFont) theme.headingFont = headingFont.data.value;
  if (bodyFont) theme.bodyFont = bodyFont.data.value;

  if (backgroundImage?.data) {
    const imageData = await fetch(backgroundImage.data.src);
    if (imageData.status === 200) {
      const binary = await imageData.blob();
      const blob = await agent.com.atproto.repo.uploadBlob(binary, {
        headers: { "Content-Type": binary.type },
      });
      theme.backgroundImage = {
        $type: "pub.leaflet.theme.backgroundImage",
        image: blob.data.blob,
        repeat: !!backgroundImageRepeat?.data.value,
        ...(backgroundImageRepeat?.data.value && {
          width: Math.floor(backgroundImageRepeat.data.value),
        }),
      };
    } else
      console.error(
        "[publish] theme background image fetch failed",
        backgroundImage.data.src,
        imageData.status,
      );
  }

  if (wordmarkImage?.data) {
    const imageData = await fetch(wordmarkImage.data.src);
    if (imageData.status === 200) {
      const binary = await imageData.blob();
      const blob = await agent.com.atproto.repo.uploadBlob(binary, {
        headers: { "Content-Type": binary.type },
      });
      theme.wordmark = {
        $type: "pub.leaflet.theme.wordmark",
        image: blob.data.blob,
        ...(wordmarkWidth?.data.value && {
          width: Math.floor(wordmarkWidth.data.value),
        }),
        // Intrinsic dimensions let renderers reserve space before the image
        // loads, avoiding layout shift.
        ...(wordmarkImage.data.width &&
          wordmarkImage.data.height && {
            aspectRatio: {
              width: wordmarkImage.data.width,
              height: wordmarkImage.data.height,
            },
          }),
      };
    } else
      console.error(
        "[publish] wordmark image fetch failed",
        wordmarkImage.data.src,
        imageData.status,
      );
  }

  return theme;
}
