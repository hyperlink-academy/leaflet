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
  const [edges, setEdges] = useState({ left: false, right: false });

  function measure() {
    const element = scrollport.current;
    if (!element) return;
    const max = element.scrollWidth - element.clientWidth;
    const style = getComputedStyle(element);
    const offset =
      style.direction === "rtl" ? max + element.scrollLeft : element.scrollLeft;
    element.style.setProperty("--table-scroll-x", `${element.scrollLeft}px`);
    const left = offset > 1;
    const right = max - offset > 1;
    setEdges((old) =>
      old.left === left && old.right === right ? old : { left, right },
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
        className={`overflow-x-auto overscroll-x-contain ${gripInset ? "pointer-events-none relative z-10 -mt-2.5 -ml-2.5 pt-2.5 pl-2.5" : ""} ${gripInset && edges.left ? "[clip-path:inset(0_0_0_0.625rem)]" : ""}`}
        tabIndex={label ? 0 : undefined}
        role={label ? "region" : undefined}
        aria-label={label}
        onScroll={measure}
        onWheel={(event) => {
          if (Math.abs(event.deltaX) > Math.abs(event.deltaY))
            event.stopPropagation();
        }}
      >
        <div className="relative pointer-events-auto">
          {children}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 translate-x-(--table-scroll-x) print:hidden"
          >
            {selected && (
              <div
                data-table-selection-border=""
                className={`absolute inset-0 z-1 rounded-lg border-2 border-border ${edges.left ? "rounded-l-none!" : ""} ${edges.right ? "rounded-r-none!" : ""}`}
              />
            )}
            {edges.left && (
              <div
                data-scroll-edge="left"
                className="absolute inset-y-0 left-0 z-2 w-[3px] bg-tertiary"
              />
            )}
            {edges.right && (
              <div
                data-scroll-edge="right"
                className="absolute inset-y-0 right-0 z-2 w-[3px] bg-tertiary"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
