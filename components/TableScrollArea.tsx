"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function TableScrollArea({
  children,
  columnGripInset = false,
  selected = false,
  label,
}: {
  children: ReactNode;
  columnGripInset?: boolean;
  selected?: boolean;
  label?: string;
}) {
  const scrollport = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false, bottom: 0 });

  function measure() {
    const element = scrollport.current;
    if (!element) return;
    const max = element.scrollWidth - element.clientWidth;
    const style = getComputedStyle(element);
    const offset =
      style.direction === "rtl" ? max + element.scrollLeft : element.scrollLeft;
    const left = offset > 1;
    const right = max - offset > 1;
    const bottom = element.offsetHeight - element.clientHeight;
    setEdges((old) =>
      old.left === left && old.right === right && old.bottom === bottom
        ? old
        : { left, right, bottom },
    );
  }

  useLayoutEffect(() => {
    const element = scrollport.current;
    if (!element) return;
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    const table = element.querySelector("table");
    if (table) observer.observe(table);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative flow-root w-full min-w-0">
      <div
        ref={scrollport}
        data-table-scrollport=""
        data-table-block={label ? "" : undefined}
        // The compensated inset keeps the column grips inside the scrollport and the grid aligned.
        className={`overflow-x-auto overscroll-x-contain ${columnGripInset ? "-mt-2.5 pt-2.5" : ""}`}
        tabIndex={label ? 0 : undefined}
        role={label ? "region" : undefined}
        aria-label={label}
        onScroll={measure}
        onWheel={(event) => {
          if (Math.abs(event.deltaX) > Math.abs(event.deltaY))
            event.stopPropagation();
        }}
      >
        {children}
      </div>
      {selected && (
        <div
          aria-hidden
          className={`block-border-selected pointer-events-none absolute inset-x-0 top-0 print:hidden ${edges.left ? "rounded-l-none!" : ""} ${edges.right ? "rounded-r-none!" : ""}`}
          style={{ bottom: edges.bottom }}
        />
      )}
      {edges.left && (
        <div
          aria-hidden
          data-scroll-edge="left"
          className="pointer-events-none absolute -top-[3px] left-0 z-2 w-[3px] bg-border-light print:hidden"
          style={{ bottom: edges.bottom - 3 }}
        />
      )}
      {edges.right && (
        <div
          aria-hidden
          data-scroll-edge="right"
          className="pointer-events-none absolute -top-[3px] right-0 z-2 w-[3px] bg-border-light print:hidden"
          style={{ bottom: edges.bottom - 3 }}
        />
      )}
    </div>
  );
}
