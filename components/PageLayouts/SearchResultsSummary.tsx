"use client";
import { useRef } from "react";

export function SearchResultsSummary(props: {
  query: string;
  count: number;
  total: number;
  noun: string;
  onClear: () => void;
}) {
  // Stays mounted so screen readers announce the first search, and takes focus
  // when Clear disappears. Out of flow while idle so flex gaps skip it.
  let ref = useRef<HTMLDivElement>(null);
  let active = !!props.query.trim();

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`searchResultsSummary outline-none ${active ? "" : "sr-only"}`}
    >
      <div role="status" className="contents">
        {active && (
          <span className="text-sm text-tertiary">
            {props.count.toLocaleString()} of {props.total.toLocaleString()}{" "}
            {props.noun}
            {props.total === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {active && (
        <button
          type="button"
          className="text-sm font-bold text-accent-contrast ml-2 mb-2"
          onClick={() => {
            props.onClear();
            ref.current?.focus();
          }}
        >
          Clear
        </button>
      )}
    </div>
  );
}
