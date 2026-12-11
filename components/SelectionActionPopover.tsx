"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

type SelectionContext = {
  selection: Selection;
  range: Range;
  container: Element;
};

function locateSelection(containerSelector: string): SelectionContext | null {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || !selection.toString())
    return null;

  const range = selection.getRangeAt(0);
  const ancestor = range.commonAncestorContainer;
  const element =
    ancestor.nodeType === Node.ELEMENT_NODE
      ? (ancestor as Element)
      : ancestor.parentElement;
  const container = element?.closest(containerSelector);
  return container ? { selection, range, container } : null;
}

export function SelectionActionPopover<T>(props: {
  containerSelector: string;
  resolve: (ctx: SelectionContext) => T | null;
  children: (data: T) => ReactNode;
  id?: string;
  className?: string;
}) {
  const [data, setData] = useState<T | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const resolve = useRef(props.resolve);
  resolve.current = props.resolve;
  const { containerSelector } = props;

  useEffect(() => {
    function selectionChanged() {
      const ctx = locateSelection(containerSelector);
      const next = ctx ? resolve.current(ctx) ?? null : null;
      setData(() => next);
    }
    document.addEventListener("selectionchange", selectionChanged);
    return () =>
      document.removeEventListener("selectionchange", selectionChanged);
  }, [containerSelector]);

  const open = data !== null;
  useLayoutEffect(() => {
    if (!open || !layer.current || !popover.current) return;
    const origin = layer.current;
    const box = popover.current;
    const viewport = window.visualViewport;

    function position() {
      const ctx = locateSelection(containerSelector);
      box.style.visibility = ctx ? "" : "hidden";
      if (!ctx) return;

      const { selection, range } = ctx;
      const backward =
        selection.direction === "backward" ||
        (selection.direction === undefined &&
          selection.focusNode === range.startContainer &&
          selection.focusOffset === range.startOffset);
      const rects = range.getClientRects();
      const focus =
        (backward ? rects[0] : rects[rects.length - 1]) ??
        range.getBoundingClientRect();
      // Measure both in client coordinates. Safari's fixed CSS origin can
      // differ from the origin of Range rects when the visual viewport pans.
      const fixed = origin.getBoundingClientRect();
      const width = box.offsetWidth;
      const height = box.offsetHeight;
      const center = (backward ? focus.left : focus.right) - fixed.left;
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const right = left - 16 + (viewport?.width ?? window.innerWidth);
      const top = (viewport?.offsetTop ?? 0) + 8;
      const bottom = top - 16 + (viewport?.height ?? window.innerHeight);
      const above = focus.top - fixed.top - height - 8;
      const below = focus.bottom - fixed.top + 8;
      const preferred = backward
        ? above >= top
          ? above
          : below
        : below + height <= bottom
          ? below
          : above;
      box.style.left = `${Math.max(left, Math.min(center - width / 2, right - width))}px`;
      box.style.top = `${Math.max(top, Math.min(preferred, bottom - height))}px`;
    }

    let frame = 0;
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        position();
      });
    }

    position();
    document.addEventListener("selectionchange", schedule);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    viewport?.addEventListener("resize", schedule);
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(position);
    observer?.observe(box);
    const layout = origin.closest(".viewportSizeLayout");
    if (layout) observer?.observe(layout);
    return () => {
      document.removeEventListener("selectionchange", schedule);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      viewport?.removeEventListener("resize", schedule);
      observer?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [containerSelector, open]);

  if (data === null) return null;
  return (
    <div ref={layer} className="pointer-events-none fixed top-0 left-0 z-20">
      <div
        ref={popover}
        id={props.id}
        className={`pointer-events-auto absolute w-max ${
          props.className ??
          "accent-container border border-border-light text-accent-contrast px-1 flex gap-1 text-sm justify-center text-center items-center"
        }`}
      >
        {props.children(data)}
      </div>
    </div>
  );
}
