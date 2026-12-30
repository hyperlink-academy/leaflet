"use client";
import { usePostFrame } from "./postFrame";
import { goToSection, useSectionHref } from "./sectionNavigation";

// Makes a heading's text a link to the heading itself.
export function HeadingLink(props: {
  id: string;
  pageId?: string;
  children: React.ReactNode;
}) {
  let { id, pageId } = props;
  let { ownsUrl } = usePostFrame();
  let sectionHref = useSectionHref(pageId);
  return (
    <a
      href={sectionHref(id)}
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
