"use client";
import { useEffect, useRef } from "react";
import { usePostFrame } from "./postFrame";

export function sectionHref(id: string, pageId?: string) {
  return pageId ? `?page=${pageId}#${id}` : `#${id}`;
}

// A section's address on the post's own site, wherever it's being read.
export function sectionUrl(postUrl: string, id: string, pageId?: string) {
  let url = new URL(postUrl, window.location.origin);
  url.search = "";
  if (pageId) url.searchParams.set("page", pageId);
  url.hash = id;
  return url.toString();
}

export function findSection(scroller: Element | null, id: string) {
  return (
    scroller?.querySelector<HTMLElement>(`[data-index]#${CSS.escape(id)}`) ??
    null
  );
}

function scrollToSection(heading: Element | null) {
  heading?.scrollIntoView({ block: "start", inline: "center" });
}

// Moves to a section and puts its address in the URL bar without the page load
// a changed ?page= would cause.
export function goToSection(
  heading: Element | null,
  section: { id: string; pageId?: string },
  ownsUrl: boolean,
) {
  if (ownsUrl) {
    let url = new URL(window.location.href);
    let samePage =
      (url.searchParams.get("page") ?? undefined) === section.pageId;
    // An open drawer reads ?page= to know which page it sits beside.
    if (samePage || !url.searchParams.has("interactionDrawer")) {
      if (section.pageId) url.searchParams.set("page", section.pageId);
      else url.searchParams.delete("page");
      url.hash = section.id;
      if (url.href !== window.location.href)
        window.history.pushState(null, "", url);
    }
  }
  scrollToSection(heading);
}

function sectionInUrl(pageId?: string) {
  let page = new URLSearchParams(window.location.search).get("page");
  if ((page ?? undefined) !== pageId) return null;
  try {
    return decodeURIComponent(window.location.hash.slice(1)) || null;
  } catch {
    return null;
  }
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
