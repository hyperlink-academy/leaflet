"use client";
import { usePathname } from "next/navigation";
import {
  PubLeafletPagesCanvas,
  PubLeafletPagesLinearDocument,
} from "lexicons/api";
import { getDocumentPages, hasLeafletContent } from "lexicons/src/normalize";
import { useReaderFollowsPostTheme } from "src/hooks/useReaderFollowsPostTheme";
import { useReaderPostViewer } from "src/useReaderPostViewer";
import {
  BaseThemeProvider,
  CardBorderHiddenContext,
  ThemeBackgroundProvider,
  useLeafletTheme,
} from "./ThemeProvider";
import { usePostTheme } from "./PublicationThemeProvider";
import { windowColors } from "./themeColors";
import { useHomeDarkColors } from "./useThemeColors";

// Themes the app around the viewer's home page and reader. A post open in the
// reader takes the whole window over, and closing it brings the viewer's own
// theme back.
export function HomeThemeProvider(props: {
  entityID: string;
  children: React.ReactNode;
}) {
  let homeTheme = useLeafletTheme(props);
  let homeDark = useHomeDarkColors(props.entityID);
  let inReader = usePathname().startsWith("/reader");
  let postTheme = useOpenPostTheme(inReader);
  let theme = postTheme ?? { ...homeTheme, dark: homeDark };

  return (
    <CardBorderHiddenContext.Provider value={!theme.showPageBackground}>
      <BaseThemeProvider
        {...theme}
        className={inReader ? "themeTransition" : undefined}
      >
        <ThemeBackgroundProvider entityID={postTheme ? "" : props.entityID}>
          {props.children}
        </ThemeBackgroundProvider>
      </BaseThemeProvider>
    </CardBorderHiddenContext.Provider>
  );
}

function useOpenPostTheme(inReader: boolean) {
  let { followsPostTheme } = useReaderFollowsPostTheme();
  let post = useReaderPostViewer((s) =>
    s.index === null ? undefined : s.queue[s.index],
  );
  let openPage = useReaderPostViewer((s) => s.pages.at(-1));
  let postRecord = post?.documents.data;
  let pubRecord = post?.publication?.pubRecord;
  let theme = usePostTheme(postRecord, pubRecord);

  if (!followsPostTheme || !inReader || !postRecord) return null;
  // A post from elsewhere that names no colors leaves nothing to follow.
  let hasTheme =
    hasLeafletContent(postRecord) ||
    [pubRecord, postRecord].some((r) => r?.theme || r?.basicTheme);
  if (!hasTheme) return null;

  let pages = getDocumentPages(postRecord)?.filter(
    (p) =>
      PubLeafletPagesLinearDocument.isMain(p) ||
      PubLeafletPagesCanvas.isMain(p),
  );
  let page = !openPage
    ? pages?.[0]
    : openPage.type === "doc"
      ? pages?.find((p) => p.id === openPage.id)
      : undefined;
  return { ...theme, ...windowColors(theme, page?.theme) };
}
