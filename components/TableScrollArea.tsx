"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function TableScrollArea({
  children,
  gripInset = false,
  selected = false,
  label,
}: {
  children: ReactNode;
  gripInset?: boolean;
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
        // The compensated inset keeps the grips inside the scrollport and the grid aligned.
        className={`overflow-x-auto overscroll-x-contain ${gripInset ? "-mt-2.5 -ml-2.5 pt-2.5 pl-2.5" : ""} ${gripInset && edges.left ? "[clip-path:inset(0_0_0_0.625rem)]" : ""}`}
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
          className={`pointer-events-none absolute inset-x-0 top-0 rounded-lg border-2 border-border print:hidden ${edges.left ? "rounded-l-none!" : ""} ${edges.right ? "rounded-r-none!" : ""}`}
          style={{ bottom: edges.bottom }}
        />
      )}
      {edges.left && (
        <div
          aria-hidden
          data-scroll-edge="left"
          className="pointer-events-none absolute top-0 left-0 z-10 w-[3px] bg-tertiary print:hidden"
          style={{ bottom: edges.bottom }}
        />
      )}
      {edges.right && (
        <div
          aria-hidden
          data-scroll-edge="right"
          className="pointer-events-none absolute top-0 right-0 z-10 w-[3px] bg-tertiary print:hidden"
          style={{ bottom: edges.bottom }}
        />
      )}
    </div>
  );
}
