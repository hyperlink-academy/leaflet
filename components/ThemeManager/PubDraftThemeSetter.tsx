"use client";
import { useState } from "react";
import { useEntity, useReplicache } from "src/replicache";
import { addImage } from "src/utils/addImage";
import { pickers } from "./ThemeSetter";
import { themeColorKeys } from "./themeColors";
import { useLeafletThemeEditor } from "./useThemeEditor";
import { useColorAttribute } from "./useColorAttribute";
import type { ImageState, PubThemePanelState } from "./PubThemeSetter";
import {
  usePublicationData,
  useNormalizedPublicationRecord,
} from "app/(app)/(identity)/lish/[did]/[publication]/dashboard/PublicationSWRProvider";
import { resolvePublicationTheme } from "lexicons/src/normalize";
import { themeFacts, themeFactAttributes } from "./themeFacts";

// Pub theme editing state backed by theme/* facts on a publication's draft
// leaflet root; edits persist as draft state and go live on the next publish.
export function useDraftPubThemeState(): PubThemePanelState {
  let [openPicker, setOpenPicker] = useState<pickers>("null");
  let { rep, undoManager, rootEntity } = useReplicache();
  let { data } = usePublicationData();
  let record = useNormalizedPublicationRecord();

  let editor = useLeafletThemeEditor(rootEntity);
  let highlight1 = useEntity(rootEntity, "theme/highlight-1")?.data.value;
  let highlight2 = useColorAttribute(rootEntity, "theme/highlight-2");
  let highlight3 = useColorAttribute(rootEntity, "theme/highlight-3");
  let cardBorderHidden = !!useEntity(rootEntity, "theme/card-border-hidden")
    ?.data.value;
  let showPageBackground = !cardBorderHidden;
  let bgImage = useEntity(rootEntity, "theme/background-image");
  let bgImageRepeat = useEntity(rootEntity, "theme/background-image-repeat");
  let pageWidth = useEntity(rootEntity, "theme/page-width")?.data.value || 624;
  let headingFont = useEntity(rootEntity, "theme/heading-font")?.data.value;
  let bodyFont = useEntity(rootEntity, "theme/body-font")?.data.value;

  let image: ImageState | null = bgImage
    ? { src: bgImage.data.src, repeat: bgImageRepeat?.data.value ?? null }
    : null;

  let setTheme: PubThemePanelState["setTheme"] = (action) => {
    let next = typeof action === "function" ? action(editor.colors) : action;
    let changed = themeColorKeys.filter(
      (key) => next[key] && next[key] !== editor.colors[key],
    );
    editor.setColors(
      Object.fromEntries(changed.map((key) => [key, next[key]])),
    );
  };

  let setShowPageBackground = (s: boolean) => {
    rep?.mutate.assertFact({
      entity: rootEntity,
      attribute: "theme/card-border-hidden",
      data: { type: "boolean", value: !s },
    });
  };

  let setImage = async (i: ImageState | null) => {
    if (!rep) return;
    if (i === null) {
      await rep.mutate.retractAttribute({
        entity: rootEntity,
        attribute: ["theme/background-image", "theme/background-image-repeat"],
      });
      return;
    }
    await undoManager.withUndoGroup(async () => {
      if (i.file)
        await addImage(i.file, rep, {
          entityID: rootEntity,
          attribute: "theme/background-image",
        });
      if (i.repeat) {
        await rep.mutate.assertFact({
          entity: rootEntity,
          attribute: "theme/background-image-repeat",
          data: { type: "number", value: i.repeat },
        });
      } else {
        await rep.mutate.retractAttribute({
          entity: rootEntity,
          attribute: "theme/background-image-repeat",
        });
      }
    });
  };

  let setPageWidth = (w: number) => {
    rep?.mutate.assertFact({
      entity: rootEntity,
      attribute: "theme/page-width",
      data: { type: "number", value: w },
    });
  };

  let setFont =
    (attribute: "theme/heading-font" | "theme/body-font") =>
    (f: string | undefined) => {
      if (f === undefined) {
        rep?.mutate.retractAttribute({ entity: rootEntity, attribute });
      } else {
        rep?.mutate.assertFact({
          entity: rootEntity,
          attribute,
          data: { type: "string", value: f },
        });
      }
    };

  let resetTheme = async () => {
    if (!rep) return;
    let facts = themeFacts(
      resolvePublicationTheme(record),
      data?.publication?.identity_did || "",
    );
    // Clear all theme facts and write the defaults as one undo step, matching
    // the other theme setters in this hook.
    await undoManager.withUndoGroup(async () => {
      await rep.mutate.retractAttribute({
        entity: rootEntity,
        attribute: [...themeFactAttributes],
      });
      await Promise.all(
        facts.map((f) =>
          rep.mutate.assertFact({
            entity: rootEntity,
            ...f,
          } as Parameters<typeof rep.mutate.assertFact>[0]),
        ),
      );
    });
  };

  return {
    openPicker,
    setOpenPicker,
    schemes: editor,
    showPageBackground,
    setShowPageBackground,
    localPubTheme: {
      ...editor.colors,
      highlight1,
      highlight2,
      highlight3,
      showPageBackground,
      pageWidth,
      headingFontId: headingFont,
      bodyFontId: bodyFont,
    },
    setTheme,
    image,
    setImage,
    pageWidth,
    setPageWidth,
    headingFont,
    setHeadingFont: setFont("theme/heading-font"),
    bodyFont,
    setBodyFont: setFont("theme/body-font"),
    pubBGImage: image?.src ?? null,
    leafletBGRepeat: image?.repeat ?? null,
    resetTheme,
  };
}
