"use client";
import { useDocumentOptional } from "contexts/DocumentContext";
import { usePostFrame } from "./postFrame";
import { goToSection, sectionHref } from "./sectionNavigation";

// Makes a heading's text a link to the heading itself.
export function HeadingLink(props: {
  id: string;
  pageId?: string;
  children: React.ReactNode;
}) {
  let { id, pageId } = props;
  let { ownsUrl } = usePostFrame();
  let postUrl = useDocumentOptional()?.postUrl;
  let href = sectionHref(id, pageId);
  return (
    <a
      href={ownsUrl || !postUrl ? href : `${postUrl}${href}`}
      data-canvas-passive
      className="no-underline text-inherit cursor-pointer"
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        goToSection(
          e.currentTarget.closest("[data-index]"),
          { id, pageId },
          ownsUrl,
        );
      }}
    >
      {props.children}
    </a>
  );
}
