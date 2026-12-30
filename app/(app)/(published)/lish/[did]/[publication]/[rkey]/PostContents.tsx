"use client";
import { useEffect, useRef, useState } from "react";
import { Popover } from "components/Popover";
import { ContentsTiny } from "components/Icons/ContentsTiny";
import { GoBackTiny } from "components/Icons/GoBackTiny";
import { BlockDocPageSmall } from "components/Icons/BlockDocPageSmall";
import { useDocument } from "contexts/DocumentContext";
import type { PostOutline } from "src/utils/postOutline";
import { usePostFrame } from "./postFrame";
import { goToPlace, pageScrollerId, sectionAtTop } from "./sectionNavigation";

// How far the button reaches into the page's top right corner, for the content
// that starts there to keep clear of. On a phone a subpage's close button sits
// in the same corner.
export const CONTENTS_BUTTON_CLEARANCE =
  "before:content-[''] before:float-right before:w-[72px] before:h-9 sm:before:w-11 sm:before:h-8";

// A button floating in the corner of a page that opens the post's contents.
// Rendered outside the page's scroller, so it stays put as the page scrolls.
export function PostContents(props: { outline: PostOutline; pageId?: string }) {
  let [open, setOpen] = useState(false);
  let destination = useRef<HTMLElement | null>(null);

  return (
    <div
      className={`postContents absolute z-10 top-1.5 sm:right-4 ${props.pageId ? "right-10" : "right-2"}`}
    >
      <Popover
        open={open}
        onOpenChange={(open) => {
          if (open) destination.current = null;
          setOpen(open);
        }}
        asChild
        align="end"
        className="w-72 px-0! py-1.5!"
        onOpenAutoFocus={(e) => {
          let current = (e.currentTarget as HTMLElement).querySelector(
            "[aria-current]",
          );
          if (!current) return;
          e.preventDefault();
          (current as HTMLElement).focus();
        }}
        onCloseAutoFocus={(e) => {
          if (!destination.current) return;
          e.preventDefault();
          destination.current.tabIndex = -1;
          destination.current.focus({ preventScroll: true });
        }}
        trigger={
          <button
            aria-label="Contents"
            className="relative after:absolute after:-inset-1 rounded-full shadow-md
              bg-bg-page border border-border text-tertiary
              hover:text-primary data-[state=open]:text-primary"
          >
            <span className="flex items-center justify-center size-[34px]">
              <ContentsTiny />
            </span>
          </button>
        }
      >
        <ContentsList
          {...props}
          onNavigate={(element) => {
            destination.current = element;
            setOpen(false);
          }}
        />
      </Popover>
    </div>
  );
}

// Starts from the page it's opened on, and from a subpage leads back up to the
// pages above.
function ContentsList(props: {
  outline: PostOutline;
  pageId?: string;
  onNavigate: (element: HTMLElement | null) => void;
}) {
  let { outline, pageId } = props;
  let { uri, postUrl } = useDocument();
  let frame = usePostFrame();
  let [viewedPageId, setViewedPageId] = useState(pageId);
  let [currentSection] = useState(() =>
    sectionAtTop(
      document.getElementById(pageScrollerId(uri, pageId)),
      outline
        .get(pageId)
        ?.entries.flatMap((e) => (e.type === "section" ? [e.id] : [])) ?? [],
    ),
  );
  let currentLink = useRef<HTMLAnchorElement>(null);
  let viewingOwnPage = viewedPageId === pageId;

  useEffect(() => {
    if (!viewingOwnPage) currentLink.current?.focus();
  }, [viewingOwnPage, viewedPageId]);

  let page = outline.get(viewedPageId);
  if (!page) return null;
  let { parent } = page;

  // Where the reader is in the page being viewed: on another page, that's the
  // entry leading down to theirs.
  let currentPageId: string | undefined;
  for (let p = outline.get(pageId); p && p !== page; p = p.parent)
    currentPageId = p.pageId;

  let linkTo = (
    place: { id?: string; pageId?: string; parentPageId?: string },
    current: false | "page" | "location",
  ) => ({
    ref: current ? currentLink : undefined,
    "aria-current": current || undefined,
    href: `${frame.ownsUrl ? window.location.pathname : postUrl}${
      place.pageId ? `?page=${place.pageId}` : ""
    }${place.id ? `#${place.id}` : ""}`,
    onClick: (e: React.MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      props.onNavigate(goToPlace(frame, uri, place));
    },
  });

  return (
    <>
      {parent && (
        <button
          className="flex items-center gap-2 px-3 py-2 sm:py-1 mb-1.5 text-sm text-tertiary text-left hover:text-accent-contrast border-b border-border-light"
          onClick={() => setViewedPageId(parent.pageId)}
        >
          <span className="shrink-0">
            <GoBackTiny />
          </span>
          <span className="truncate">
            <span className="sr-only">Back to contents of </span>
            {parent.title}
          </span>
        </button>
      )}
      <nav
        aria-label="Contents"
        className="flex flex-col min-h-0 overflow-y-auto overscroll-contain"
      >
        <a
          {...linkTo(
            { pageId: page.pageId, parentPageId: parent?.pageId },
            viewingOwnPage && !currentSection && "location",
          )}
          className={`${rowClassName} px-3 font-bold text-primary`}
        >
          {page.pageId && <PageIcon />}
          <span className="line-clamp-2 min-w-0">{page.title}</span>
        </a>
        <ul>
          {page.entries.map((entry) => (
            <li key={entry.type === "page" ? entry.pageId : `#${entry.id}`}>
              <a
                {...(entry.type === "page"
                  ? linkTo(
                      { pageId: entry.pageId, parentPageId: page.pageId },
                      entry.pageId === currentPageId && "page",
                    )
                  : linkTo(
                      {
                        id: entry.id,
                        pageId: page.pageId,
                        parentPageId: parent?.pageId,
                      },
                      viewingOwnPage &&
                        entry.id === currentSection &&
                        "location",
                    ))}
                style={{ paddingLeft: `${12 + entry.depth * 14}px` }}
                className={`${rowClassName} pr-3 ${entry.depth === 0 ? "text-primary" : "text-secondary"}`}
              >
                {entry.type === "page" && <PageIcon />}
                <span className="line-clamp-2 min-w-0">{entry.text}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}

const rowClassName =
  "flex gap-1.5 py-2.5 sm:py-1 leading-snug no-underline! aria-[current]:font-bold aria-[current]:text-accent-contrast hover:bg-[var(--accent-light)] focus-visible:bg-[var(--accent-light)]";

const PageIcon = () => (
  <>
    <BlockDocPageSmall
      aria-hidden
      width={18}
      height={18}
      className="shrink-0 mt-px"
    />
    <span className="sr-only">Page: </span>
  </>
);
