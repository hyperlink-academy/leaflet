"use client";

import {
  createContext,
  CSSProperties,
  useContext,
  useEffect,
  useMemo,
} from "react";

// Context for cardBorderHidden
export const CardBorderHiddenContext = createContext<boolean>(false);

export function useCardBorderHiddenContext() {
  return useContext(CardBorderHiddenContext);
}

// Context for hasBackgroundImage
const HasBackgroundImageContext = createContext<boolean>(false);

function useHasBackgroundImageContext() {
  return useContext(HasBackgroundImageContext);
}
import { colorToString, useColorAttribute } from "./useColorAttribute";
import { Color as AriaColor, parseColor } from "react-aria-components";

import { useEntity } from "src/replicache";
import { useLeafletPublicationData } from "components/PageSWRDataProvider";
import {
  PublicationBackgroundProvider,
  PublicationThemeProvider,
} from "./PublicationThemeProvider";
import type { ThemeColors } from "./themeColors";
import { useDarkThemeColors, usePageColors } from "./useThemeColors";
import { pageThemeVariables, themeVariables } from "./themeVariables";
import {
  getFontConfig,
  getGoogleFontsUrl,
  getFontFamilyValue,
  getFontBaseSize,
  defaultFontId,
} from "src/fonts";

//Create a wrapper that applies a theme to each page
export function ThemeProvider(props: {
  entityID: string | null;
  local?: boolean;
  children: React.ReactNode;
  className?: string;
  initialHeadingFontId?: string;
  initialBodyFontId?: string;
}) {
  let { data: pub, normalizedPublication } = useLeafletPublicationData();
  if (!pub || !pub.publications) return <LeafletThemeProvider {...props} />;
  return (
    <PublicationThemeProvider
      {...props}
      record={normalizedPublication}
      pub_creator={pub.publications?.identity_did}
    />
  );
}
// for PUBLICATIONS: define Aria Colors for each value and use BaseThemeProvider to wrap the content of the page in the theme

// for LEAFLETS : define Aria Colors for each value and use BaseThemeProvider to wrap the content of the page in the theme
export function LeafletThemeProvider(props: {
  entityID: string | null;
  local?: boolean;
  children: React.ReactNode;
  initialHeadingFontId?: string;
  initialBodyFontId?: string;
}) {
  let theme = useLeafletTheme(props);

  return (
    <CardBorderHiddenContext.Provider value={!theme.showPageBackground}>
      <HasBackgroundImageContext.Provider value={theme.hasBackgroundImage}>
        <BaseThemeProvider local={props.local} {...theme}>
          {props.children}
        </BaseThemeProvider>
      </HasBackgroundImageContext.Provider>
    </CardBorderHiddenContext.Provider>
  );
}

export function useLeafletTheme(props: {
  entityID: string | null;
  initialHeadingFontId?: string;
  initialBodyFontId?: string;
}) {
  let bgLeaflet = useColorAttribute(props.entityID, "theme/page-background");
  let bgPage = useColorAttribute(props.entityID, "theme/card-background");
  let cardBorderHiddenValue = useEntity(
    props.entityID,
    "theme/card-border-hidden",
  )?.data.value;
  let showPageBackground = !cardBorderHiddenValue;
  let backgroundImage = useEntity(props.entityID, "theme/background-image");
  let hasBackgroundImage = !!backgroundImage;
  let primary = useColorAttribute(props.entityID, "theme/primary");

  let highlight1 = useEntity(props.entityID, "theme/highlight-1");
  let highlight2 = useColorAttribute(props.entityID, "theme/highlight-2");
  let highlight3 = useColorAttribute(props.entityID, "theme/highlight-3");

  let accent1 = useColorAttribute(props.entityID, "theme/accent-background");
  let accent2 = useColorAttribute(props.entityID, "theme/accent-text");
  let dark = useDarkThemeColors(props.entityID);

  let pageWidth = useEntity(props.entityID, "theme/page-width");
  // Use initial font IDs as fallback until Replicache syncs
  let headingFontId =
    useEntity(props.entityID, "theme/heading-font")?.data.value ??
    props.initialHeadingFontId;
  let bodyFontId =
    useEntity(props.entityID, "theme/body-font")?.data.value ??
    props.initialBodyFontId;

  return {
    bgLeaflet,
    bgPage,
    primary,
    highlight1: highlight1?.data.value,
    highlight2,
    highlight3,
    accent1,
    accent2,
    dark,
    showPageBackground,
    pageWidth: pageWidth?.data.value,
    hasBackgroundImage,
    headingFontId,
    bodyFontId,
  };
}

// handles setting all the Aria Color values to CSS Variables and wrapping the page the theme providers
export const BaseThemeProvider = ({
  local,
  bgLeaflet,
  bgPage,
  primary,
  accent1,
  accent2,
  dark,
  highlight1,
  highlight2,
  highlight3,
  showPageBackground,
  pageWidth,
  hasBackgroundImage,
  headingFontId,
  bodyFontId,
  className,
  children,
}: {
  local?: boolean;
  showPageBackground?: boolean;
  hasBackgroundImage?: boolean;
  bgLeaflet: AriaColor;
  bgPage: AriaColor;
  primary: AriaColor;
  accent1: AriaColor;
  accent2: AriaColor;
  dark?: ThemeColors;
  highlight1?: string;
  highlight2: AriaColor;
  highlight3: AriaColor;
  pageWidth?: number;
  headingFontId?: string;
  bodyFontId?: string;
  className?: string;
  children: React.ReactNode;
}) => {
  // Get font configs for CSS variables.
  // When using the default font (Quattro), use var(--font-quattro) which is
  // always available via next/font/local in layout.tsx, rather than the raw
  // font-family name 'iA Writer Quattro V' which depends on a dynamic @font-face.
  // When both heading and body are default, omit the variables entirely so the
  // CSS fallback var(--theme-font, var(--font-quattro)) resolves naturally.
  const isDefaultBody = !bodyFontId || bodyFontId === defaultFontId;
  const isDefaultHeading = !headingFontId || headingFontId === defaultFontId;
  const headingFontConfig = getFontConfig(headingFontId);
  const bodyFontConfig = getFontConfig(bodyFontId);
  const headingFontValue = isDefaultHeading
    ? isDefaultBody
      ? undefined
      : "var(--font-quattro)"
    : getFontFamilyValue(headingFontConfig);
  const bodyFontValue = isDefaultBody
    ? isDefaultHeading
      ? undefined
      : "var(--font-quattro)"
    : getFontFamilyValue(bodyFontConfig);
  const bodyFontBaseSize = isDefaultBody
    ? undefined
    : getFontBaseSize(bodyFontConfig);
  const headingGoogleFontsUrl = getGoogleFontsUrl(headingFontConfig);
  const bodyGoogleFontsUrl = getGoogleFontsUrl(bodyFontConfig);

  // Dynamically load Google Fonts when fonts change. This runs even in `local`
  // mode (unlike the CSS-variable effect below): injecting the stylesheet into
  // <head> is a global, idempotent side effect, and editing contexts that scope
  // their theme locally (e.g. the publication draft editor) still need the
  // @font-face available so font changes apply immediately instead of falling
  // back to the browser default until a reload.
  useEffect(() => {
    const loadGoogleFont = (url: string | null, fontFamily: string) => {
      if (!url) return;

      const existingLink = document.querySelector(`link[href="${url}"]`);
      if (existingLink) return;
      if (document.querySelector(`style[data-google-fonts="${url}"]`)) return;

      // Add preconnect hints if not present
      if (
        !document.querySelector('link[href="https://fonts.googleapis.com"]')
      ) {
        const preconnect1 = document.createElement("link");
        preconnect1.rel = "preconnect";
        preconnect1.href = "https://fonts.googleapis.com";
        document.head.appendChild(preconnect1);

        const preconnect2 = document.createElement("link");
        preconnect2.rel = "preconnect";
        preconnect2.href = "https://fonts.gstatic.com";
        preconnect2.crossOrigin = "anonymous";
        document.head.appendChild(preconnect2);
      }

      // Load the Google Font stylesheet
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = url;
      document.head.appendChild(link);

      // Wait for the font to actually load before it gets applied
      if (document.fonts?.load) {
        document.fonts.load(`1em "${fontFamily}"`);
      }
    };

    loadGoogleFont(headingGoogleFontsUrl, headingFontConfig.fontFamily);
    loadGoogleFont(bodyGoogleFontsUrl, bodyFontConfig.fontFamily);
  }, [
    headingGoogleFontsUrl,
    bodyGoogleFontsUrl,
    headingFontConfig.fontFamily,
    bodyFontConfig.fontFamily,
  ]);

  let variables = useMemo(
    () => ({
      ...themeVariables(
        { bgLeaflet, bgPage, primary, accent1, accent2 },
        dark,
        { showPageBackground, hasBackgroundImage },
      ),
      //highlight 1 is special because its default value is a calculated value
      "--highlight-1": highlight1
        ? `rgb(${colorToString(parseColor(`hsba(${highlight1})`), "rgb")})`
        : "color-mix(in oklab, rgb(var(--accent-contrast)), rgb(var(--bg-page)) 75%)",
      "--highlight-2": colorToString(highlight2, "rgb"),
      "--highlight-3": colorToString(highlight3, "rgb"),
      "--page-width-setting": String(pageWidth || 624),
      "--theme-heading-font": headingFontValue,
      "--theme-font": bodyFontValue,
    }),
    [
      bgLeaflet,
      bgPage,
      primary,
      accent1,
      accent2,
      dark,
      showPageBackground,
      hasBackgroundImage,
      highlight1,
      highlight2,
      highlight3,
      pageWidth,
      headingFontValue,
      bodyFontValue,
    ],
  );

  // Also published at :root so surfaces portaled out of .leafletWrapper
  // (modals) can pick the theme up. Nothing in the app chrome reads the font
  // variables, so this doesn't leak the theme font into the UI.
  useEffect(() => {
    if (local) return;
    let el = document.documentElement;
    for (let [name, value] of Object.entries(variables)) {
      if (value) el.style.setProperty(name, value);
      else el.style.removeProperty(name);
    }
    document.body.style.backgroundColor = "rgb(var(--bg-leaflet))";
  }, [local, variables]);

  useEffect(() => {
    if (local) return;
    let prefersDark = window.matchMedia("(prefers-color-scheme: dark)");
    let update = () => {
      let color = (prefersDark.matches && dark?.bgLeaflet) || bgLeaflet;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", `rgb(${colorToString(color, "rgb")})`);
    };
    update();
    prefersDark.addEventListener("change", update);
    return () => prefersDark.removeEventListener("change", update);
  }, [local, bgLeaflet, dark]);

  return (
    <div
      className={`leafletWrapper w-full text-primary h-full min-h-fit flex flex-col bg-center items-stretch ${className || ""}`}
      style={
        {
          ...variables,
          "--page-width-unitless": pageWidth || 624,
          "--page-width-units": `min(${pageWidth || 624}px, calc(var(--leaflet-layout-width, 100vw) - 12px))`,
          "--theme-font-base-size": bodyFontBaseSize
            ? `${bodyFontBaseSize}px`
            : undefined,
        } as CSSProperties
      }
    >
      {" "}
      {children}{" "}
    </div>
  );
};

let CardThemeProviderContext = createContext<null | string>(null);
export const useCardThemeEntity = () => useContext(CardThemeProviderContext);
export function NestedCardThemeProvider(props: { children: React.ReactNode }) {
  let card = useContext(CardThemeProviderContext);
  if (!card) return props.children;
  return (
    <CardThemeProvider entityID={card}>{props.children}</CardThemeProvider>
  );
}

// A page's theme is its own colors over the leaflet's. What it doesn't set is
// reset to the leaflet's (--leaflet-*, globals.css) rather than left to
// inherit: a page's preview renders inside the page that links to it, whose
// colors it would take instead.
export function CardThemeProvider(props: {
  entityID: string;
  children: React.ReactNode;
}) {
  let { own, dark } = usePageColors(props.entityID);

  return (
    <CardThemeProviderContext.Provider value={props.entityID}>
      <div
        className="contents text-primary"
        style={pageThemeVariables(own, dark) as CSSProperties}
      >
        {props.children}
      </div>
    </CardThemeProviderContext.Provider>
  );
}

// Wrapper within the Theme Wrapper that provides background image data
export const ThemeBackgroundProvider = (props: {
  entityID: string;
  children: React.ReactNode;
}) => {
  let { data: pub, normalizedPublication } = useLeafletPublicationData();
  let backgroundImage = useEntity(props.entityID, "theme/background-image");
  let backgroundImageRepeat = useEntity(
    props.entityID,
    "theme/background-image-repeat",
  );
  if (pub?.publications) {
    return (
      <PublicationBackgroundProvider
        pub_creator={pub?.publications.identity_did || ""}
        record={normalizedPublication}
      >
        {props.children}
      </PublicationBackgroundProvider>
    );
  }
  return (
    <div
      className="LeafletBackgroundWrapper w-full bg-bg-leaflet text-primary h-full flex flex-col bg-cover bg-center bg-no-repeat items-stretch"
      style={
        {
          backgroundImage: backgroundImage
            ? `url(${backgroundImage?.data.src}), url(${backgroundImage?.data.fallback})`
            : undefined,
          backgroundPosition: "center",
          backgroundRepeat: backgroundImageRepeat ? "repeat" : "no-repeat",
          backgroundSize: !backgroundImageRepeat
            ? "cover"
            : backgroundImageRepeat?.data.value,
        } as CSSProperties
      }
    >
      {props.children}
    </div>
  );
};
