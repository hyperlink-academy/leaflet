import type { CSSProperties } from "react";
import type { PubLeafletThemePage } from "lexicons/api";
import { pageDarkColors, pageOwnColors } from "./themeColors";
import { pageThemeVariables } from "./themeVariables";

// The published counterpart of CardThemeProvider.
export function PublishedPageThemeProvider(props: {
  theme: PubLeafletThemePage.Main | undefined;
  children: React.ReactNode;
}) {
  if (!props.theme) return <>{props.children}</>;
  return (
    <div
      className="contents text-primary"
      style={
        pageThemeVariables(
          pageOwnColors(props.theme),
          pageDarkColors(props.theme.dark),
        ) as CSSProperties
      }
    >
      {props.children}
    </div>
  );
}
