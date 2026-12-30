"use client";
import { useEffect, useRef } from "react";
import { useDocumentOptional } from "contexts/DocumentContext";
import { scrollIntoView } from "src/utils/scrollIntoView";
import { type PostFrame, usePostFrame } from "./postFrame";

// A place in the post: a page, or with an id, a section of it.
type PostPlace = { id?: string; pageId?: string };

export function useSectionHref(pageId?: string) {
  let { ownsUrl } = usePostFrame();
  let postUrl = useDocumentOptional()?.postUrl;
  let base = ownsUrl || !postUrl ? "" : postUrl;
  return (id: string) => `${base}${pageId ? `?page=${pageId}` : ""}#${id}`;
}

export function pageScrollerId(document_uri: string, pageId?: string) {
  return `post-page-${pageId ?? document_uri}`;
}

export function findSection(scroller: Element | null, id: string) {
  return (
    scroller?.querySelector<HTMLElement>(`[data-index]#${CSS.escape(id)}`) ??
    null
  );
}

// The section being read: the last one whose heading is in the top quarter of
// the page or above it.
export function sectionAtTop(scroller: Element | null, ids: string[]) {
  if (!scroller) return null;
  let { top, height } = scroller.getBoundingClientRect();
  let current: string | null = null;
  for (let id of ids) {
    let heading = findSection(scroller, id);
    if (!heading) continue;
    if (heading.getBoundingClientRect().top > top + height / 4) break;
    current = id;
  }
  return current;
}

function scrollToSection(heading: Element | null) {
  heading?.scrollIntoView({ block: "start", inline: "center" });
}

// Puts a place's address in the URL bar without the page load a changed ?page=
// would cause.
function pushPlace(place: PostPlace) {
  let url = new URL(window.location.href);
  let samePage = (url.searchParams.get("page") ?? undefined) === place.pageId;
  // An open drawer reads ?page= to know which page it sits beside.
  if (!samePage && url.searchParams.has("interactionDrawer")) return;
  if (place.pageId) url.searchParams.set("page", place.pageId);
  else url.searchParams.delete("page");
  url.hash = place.id ?? "";
  if (url.href !== window.location.href)
    window.history.pushState(null, "", url);
}

export function goToSection(
  heading: Element | null,
  section: { id: string; pageId?: string },
  ownsUrl: boolean,
) {
  if (ownsUrl) pushPlace(section);
  scrollToSection(heading);
}

// Moves to anywhere in the post, opening the page it's on if need be. Returns
// what was moved to.
export function goToPlace(
  frame: PostFrame,
  document_uri: string,
  place: PostPlace & { parentPageId?: string },
): HTMLElement | null {
  let { id, pageId, parentPageId } = place;
  let scrollerId = pageScrollerId(document_uri, pageId);
  let alreadyOpen = !!document.getElementById(scrollerId);
  if (pageId && !alreadyOpen)
    frame.openPage(
      parentPageId ? { type: "doc", id: parentPageId } : undefined,
      { type: "doc", id: pageId },
    );
  let scroller = document.getElementById(scrollerId);
  if (frame.ownsUrl) pushPlace(place);
  if (id) {
    let heading = findSection(scroller, id);
    if (alreadyOpen) scrollToSection(heading);
    // A page being reopened goes back to where it was left a frame later.
    else requestAnimationFrame(() => scrollToSection(heading));
    return heading;
  }
  if (alreadyOpen) {
    scroller?.scrollTo({ top: 0 });
    scrollIntoView(scrollerId);
  }
  return scroller;
}

function placeInUrl(): PostPlace {
  let pageId =
    new URLSearchParams(window.location.search).get("page") ?? undefined;
  try {
    return {
      pageId,
      id: decodeURIComponent(window.location.hash.slice(1)) || undefined,
    };
  } catch {
    return { pageId };
  }
}

function sectionInUrl(pageId?: string) {
  let place = placeInUrl();
  return place.pageId === pageId ? place.id : undefined;
}

// The browser only looks for the URL's fragment as the document loads, before
// subpages and unlocked members-only sections exist.
export function useLandOnSection(props: {
  scrollerId: string;
  pageId?: string;
  ids: string[];
}) {
  let { ownsUrl } = usePostFrame();
  let { scrollerId, pageId } = props;
  let ids = props.ids.join(" ");
  let landed = useRef(false);

  useEffect(() => {
    if (!ownsUrl || landed.current) return;
    let id = sectionInUrl(pageId);
    if (!id || !ids.split(" ").includes(id)) return;
    landed.current = true;
    let scroller = document.getElementById(scrollerId);
    // Already there, or reading something else by now.
    if (!scroller || scroller.scrollTop > 0) return;
    scrollToSection(findSection(scroller, id));
  }, [ownsUrl, scrollerId, pageId, ids]);

  useEffect(() => {
    if (!ownsUrl) return;
    let land = () => {
      let id = sectionInUrl(pageId);
      if (id)
        scrollToSection(findSection(document.getElementById(scrollerId), id));
    };
    window.addEventListener("popstate", land);
    window.addEventListener("hashchange", land);
    return () => {
      window.removeEventListener("popstate", land);
      window.removeEventListener("hashchange", land);
    };
  }, [ownsUrl, scrollerId, pageId]);
}

// Brings the page the URL names on screen, on arrival and on Back and Forward.
// Sections are left to useLandOnSection.
export function useFollowPageInUrl(document_uri: string, pageIds: string[]) {
  let frame = usePostFrame();
  let arrived = useRef(false);

  useEffect(() => {
    if (!frame.ownsUrl || arrived.current) return;
    let { id, pageId } = placeInUrl();
    if (!pageId) arrived.current = true;
    else if (document.getElementById(pageScrollerId(document_uri, pageId))) {
      arrived.current = true;
      let drawer = new URLSearchParams(window.location.search).has(
        "interactionDrawer",
      );
      if (!id && !drawer) scrollIntoView(pageScrollerId(document_uri, pageId));
    }
  }, [frame, document_uri]);

  useEffect(() => {
    if (!frame.ownsUrl) return;
    let follow = () => {
      let { id, pageId } = placeInUrl();
      let scrollerId = pageScrollerId(document_uri, pageId);
      if (document.getElementById(scrollerId)) {
        if (!id) scrollIntoView(scrollerId);
      } else if (pageId && pageIds.includes(pageId))
        frame.openPage(undefined, { type: "doc", id: pageId });
    };
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, [frame, document_uri, pageIds]);
}
