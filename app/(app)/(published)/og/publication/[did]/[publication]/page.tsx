import { BskyAgent } from "@atproto/api";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { blobRefToSrc } from "src/utils/blobRefToSrc";
import { wordmarkFromTheme, type WordmarkData } from "src/utils/wordmark";
import { FontLoader } from "components/FontLoader";
import {
  PublicationThemeProvider,
  PublicationBackgroundProvider,
} from "components/ThemeManager/PublicationThemeProvider";
import { fetchPublicationForPage } from "app/(app)/(published)/lish/[did]/[publication]/getPublicationForPage";
import { OG_CARD_LAYOUT, OG_CARD_SIZE } from "./ogCard";

// Rendered only to be screenshotted by the publication's opengraph-image route.
export const revalidate = 300;
export async function generateStaticParams() {
  return [];
}

export const metadata: Metadata = { robots: { index: false } };

const WORDMARK_MAX = { width: 1040, height: 394 };

const pageBg = "bg-[rgba(var(--bg-page),var(--bg-page-alpha))]";
const headingFont =
  "[font-family:var(--theme-heading-font,var(--theme-font,var(--font-quattro)))]";
const bodyFont = "[font-family:var(--theme-font,var(--font-quattro))]";

export default async function PublicationOgCard(props: {
  params: Promise<{ did: string; publication: string }>;
}) {
  let params = await props.params;
  let did = decodeURIComponent(params.did);
  let publication = await fetchPublicationForPage(
    did,
    decodeURIComponent(params.publication),
  );
  if (!publication) notFound();

  let record = normalizePublicationRecord(publication.record);
  let agent = new BskyAgent({ service: "https://public.api.bsky.app" });
  let handle = await agent.getProfile({ actor: did }).then(
    (res) => res.data.handle,
    () => undefined,
  );

  let name = record?.name || publication.name || "Untitled Publication";
  let iconUrl = record?.icon ? blobRefToSrc(record.icon.ref, did) : undefined;
  let wordmark = wordmarkFromTheme(record?.theme, did);
  let showPageBackground = !!record?.theme?.showPageBackground;
  let containerBg = showPageBackground ? pageBg : "";

  let byline = handle ? (
    <p
      className={`${bodyFont} w-full truncate text-center text-[40px] italic leading-snug text-tertiary`}
    >
      @{handle}
    </p>
  ) : null;

  return (
    <PublicationThemeProvider
      record={record}
      pub_creator={publication.identity_did}
    >
      <FontLoader
        headingFontId={record?.theme?.headingFont}
        bodyFontId={record?.theme?.bodyFont}
      />
      <PublicationBackgroundProvider
        record={record}
        pub_creator={publication.identity_did}
        className="overflow-hidden"
      >
        <div
          className="flex items-center justify-center overflow-hidden"
          style={{
            width: OG_CARD_SIZE.width,
            height: OG_CARD_SIZE.height,
          }}
        >
          <div
            className="flex shrink-0 items-center justify-center"
            style={{
              width: OG_CARD_LAYOUT.width,
              height: OG_CARD_LAYOUT.height,
              transform: `scale(${OG_CARD_SIZE.width / OG_CARD_LAYOUT.width})`,
            }}
          >
            {wordmark ? (
              <WordmarkCard
                wordmark={wordmark}
                name={name}
                byline={byline}
                containerBg={containerBg}
              />
            ) : (
              <NameCard
                name={name}
                iconUrl={iconUrl}
                byline={byline}
                containerBg={containerBg}
              />
            )}
          </div>
        </div>
      </PublicationBackgroundProvider>
    </PublicationThemeProvider>
  );
}

const fitNameScript = `(function () {
  var el = document.getElementById("og-pub-name");
  if (!el) return;
  var full = el.textContent;
  function lines() {
    return el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight);
  }
  function fit() {
    el.textContent = full;
    el.removeAttribute("data-lines");
    if (lines() < 2.5) return;
    el.setAttribute("data-lines", "3");
    var text = full;
    while (lines() > 3.5 && text.length > 1) {
      var cut = text.lastIndexOf(" ");
      text = (cut > 0 ? text.slice(0, cut) : text.slice(0, -1)).replace(/[\\s.,:;\\-]+$/, "");
      el.textContent = text + "\\u2026";
    }
  }
  fit();
  if (document.fonts) document.fonts.ready.then(fit);
})();`;

function NameCard(props: {
  name: string;
  iconUrl?: string;
  byline: React.ReactNode;
  containerBg: string;
}) {
  return (
    <div className="relative flex flex-col items-center">
      {props.iconUrl && (
        // Backs the top half of the icon, which pokes above the container,
        // so the whole assembly sits on the page background.
        <div
          className={`h-[98px] w-[196px] rounded-t-full ${props.containerBg}`}
        />
      )}
      <div
        className={`flex w-[1040px] flex-col items-center gap-2 rounded-[32px] px-16 pb-12 text-center ${props.iconUrl ? "pt-[104px]" : "pt-12"} ${props.containerBg}`}
      >
        <h1
          id="og-pub-name"
          suppressHydrationWarning
          className={`${headingFont} w-full wrap-break-word text-[90px] font-bold leading-[1.1] text-accent-contrast data-[lines=3]:text-[73px]`}
        >
          {props.name}
        </h1>
        {/* Size and 3-line truncation depend on how the name wraps in the
            pub's heading font, which only the browser can measure. The text
            itself is shortened because at this leading a 3rd line's
            descenders overlap a 4th line's ascenders, so any clip cuts one or
            shows the other. */}
        <script dangerouslySetInnerHTML={{ __html: fitNameScript }} />
        {props.byline}
      </div>
      {props.iconUrl && (
        <img
          src={props.iconUrl}
          alt=""
          className="absolute left-1/2 top-[10px] size-[176px] -translate-x-1/2 rounded-full object-cover"
        />
      )}
    </div>
  );
}

function WordmarkCard(props: {
  wordmark: WordmarkData;
  name: string;
  byline: React.ReactNode;
  containerBg: string;
}) {
  let ratio = props.wordmark.aspectRatio;
  // Scale to fit the max box, upscaling small uploads too; without a known
  // aspect ratio, object-contain inside the full box does the fitting.
  let scale = ratio
    ? Math.min(
        WORDMARK_MAX.width / ratio.width,
        WORDMARK_MAX.height / ratio.height,
      )
    : null;
  let size =
    ratio && scale
      ? { width: ratio.width * scale, height: ratio.height * scale }
      : WORDMARK_MAX;
  return (
    <div
      className={`flex h-[534px] w-[1104px] flex-col items-center justify-center gap-6 rounded-[32px] p-8 ${props.containerBg}`}
    >
      <img
        src={props.wordmark.src}
        alt={props.name}
        className="object-contain"
        style={size}
      />
      {props.byline}
    </div>
  );
}
