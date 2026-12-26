"use client";
import { useEffect, useRef, useState } from "react";
import { LinkSmall } from "components/Icons/LinkSmall";
import { useSmoker } from "components/Toast";
import { useDocument } from "contexts/DocumentContext";
import { sectionUrl } from "src/utils/headingAnchors";

// Lets a reader copy the link to a heading: from a button in the page's margin
// where there's hover and a margin wide enough, and otherwise from one that
// appears when the heading is clicked. Both sit outside the heading so they
// aren't read as part of it.
export function CopyableSection(props: {
  id: string;
  pageId?: string;
  title: string;
  fontSize: string;
  children: React.ReactNode;
}) {
  let { id, pageId } = props;
  let { postUrl } = useDocument();
  let smoker = useSmoker();
  let ref = useRef<HTMLDivElement>(null);
  let [tapped, setTapped] = useState(false);

  useEffect(() => {
    if (!tapped) return;
    let dismiss = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setTapped(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [tapped]);

  let copy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    let rect = e.currentTarget.getBoundingClientRect();
    // Messages are centered on their position, and the margin can be right at
    // the edge of the window.
    let position = { x: Math.max(rect.right + 5, 76), y: rect.top };
    try {
      await navigator.clipboard.writeText(
        sectionUrl(postUrl, { id, pageId }, window.location.origin),
      );
      smoker({ text: <strong>Copied Link</strong>, position });
    } catch {
      smoker({ text: "Couldn’t copy link", position, error: true });
    }
    setTapped(false);
  };

  return (
    <div
      ref={ref}
      className="relative group/section"
      onClick={() => setTapped(true)}
    >
      {props.children}
      <div
        className="absolute right-full top-0 h-[1.25em] hidden [@media(hover:hover)_and_(min-width:640px)]:flex items-center"
        style={{ fontSize: props.fontSize }}
      >
        <button
          aria-label={`Copy link to “${props.title}”`}
          title="Copy link to section"
          className="opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100 text-tertiary hover:text-accent-contrast"
          onClick={copy}
        >
          <LinkSmall width={16} height={16} />
        </button>
      </div>
      {tapped && (
        <button
          className="absolute left-0 top-full z-10 [@media(hover:hover)_and_(min-width:640px)]:hidden flex items-center gap-1.5 px-3 py-2 text-sm font-bold text-accent-contrast bg-bg-page border border-border rounded-md shadow-md"
          onClick={copy}
        >
          <LinkSmall width={16} height={16} /> Copy link to section
        </button>
      )}
    </div>
  );
}
