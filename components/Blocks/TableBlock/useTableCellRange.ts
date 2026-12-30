import { useEffect, useRef, useState } from "react";
import type { PointerEvent, RefObject } from "react";

export type CellAddress = { row: string; column: string };
type CellRange = { anchor: CellAddress; end: CellAddress };

function sameCell(a: CellAddress, b: CellAddress) {
  return a.row === b.row && a.column === b.column;
}

function tableCell(table: HTMLTableElement, target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const cell = target.closest<HTMLTableCellElement>("td, th");
  return cell?.closest("table") === table ? cell : null;
}

function addressOf(
  cell: HTMLTableCellElement,
  rows: readonly string[],
  columns: readonly string[],
): CellAddress | undefined {
  const row = rows[(cell.parentElement as HTMLTableRowElement).rowIndex];
  const column = columns[cell.cellIndex];
  if (row && column) return { row, column };
}

export function useTableCellRange({
  table,
  rows,
  columns,
  editable,
  enabled,
  context,
  onSelect,
}: {
  table: RefObject<HTMLTableElement | null>;
  rows: readonly string[];
  columns: readonly string[];
  editable: boolean;
  enabled: boolean;
  context: CellAddress;
  onSelect: (end: CellAddress) => void;
}) {
  const [range, setRange] = useState<CellRange | null>(null);
  const gesture = useRef<AbortController | null>(null);
  const suppressClick = useRef(false);
  const rowOrder = rows.join(" ");
  const columnOrder = columns.join(" ");
  useEffect(
    () => () => gesture.current?.abort(),
    [editable, rowOrder, columnOrder],
  );
  useEffect(() => {
    if (!enabled) setRange(null);
  }, [enabled]);

  const firstRow = range ? rows.indexOf(range.anchor.row) : -1;
  const lastRow = range ? rows.indexOf(range.end.row) : -1;
  const firstColumn = range ? columns.indexOf(range.anchor.column) : -1;
  const lastColumn = range ? columns.indexOf(range.end.column) : -1;
  const bounds =
    enabled && Math.min(firstRow, lastRow, firstColumn, lastColumn) >= 0
      ? {
          top: Math.min(firstRow, lastRow),
          bottom: Math.max(firstRow, lastRow),
          left: Math.min(firstColumn, lastColumn),
          right: Math.max(firstColumn, lastColumn),
        }
      : null;
  const selection = bounds ? range : null;

  function select(anchor: CellAddress, end: CellAddress) {
    const nativeSelection = window.getSelection();
    if (table.current?.contains(nativeSelection?.anchorNode ?? null))
      nativeSelection?.removeAllRanges();
    setRange({ anchor, end });
    onSelect(end);
  }

  function onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
    gesture.current?.abort();
    suppressClick.current = false;
    const element = table.current;
    if (
      !editable ||
      !element ||
      event.button !== 0 ||
      event.pointerType !== "mouse" ||
      !event.isPrimary ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      (event.target instanceof Element && event.target.closest("button, a"))
    )
      return;
    const start = tableCell(element, event.target);
    const anchor = start && addressOf(start, rows, columns);
    if (!anchor) return;

    if (event.shiftKey) {
      if (!enabled) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick.current = true;
      select(selection?.anchor ?? context, anchor);
      return;
    }

    const controller = new AbortController();
    gesture.current = controller;
    const { signal } = controller;
    let end: CellAddress | undefined;
    const pointerId = event.pointerId;
    window.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerId !== pointerId) return;
        if (!(event.buttons & 1)) {
          controller.abort();
          return;
        }
        const hit = document.elementFromPoint
          ? document.elementFromPoint(event.clientX, event.clientY)
          : event.target;
        const cell = tableCell(element, hit);
        const next = cell && addressOf(cell, rows, columns);
        if (end) event.preventDefault();
        if (!next || sameCell(next, end ?? anchor)) return;
        event.preventDefault();
        suppressClick.current = true;
        end = next;
        select(anchor, end);
      },
      { signal, passive: false },
    );
    const finish = (event: globalThis.PointerEvent) => {
      if (event.pointerId === pointerId) controller.abort();
    };
    window.addEventListener("pointerup", finish, { signal });
    window.addEventListener("pointercancel", finish, { signal });
    window.addEventListener("blur", () => controller.abort(), {
      signal,
      once: true,
    });
  }

  function move(key: string, extend: boolean, fromEditor?: CellAddress) {
    const current = fromEditor ?? selection?.end ?? context;
    const row = rows.indexOf(current.row);
    const column = columns.indexOf(current.column);
    if (row < 0 || column < 0) return;
    const nextRow = Math.min(
      rows.length - 1,
      Math.max(
        0,
        row + Number(key === "ArrowDown") - Number(key === "ArrowUp"),
      ),
    );
    const nextColumn = Math.min(
      columns.length - 1,
      Math.max(
        0,
        column + Number(key === "ArrowRight") - Number(key === "ArrowLeft"),
      ),
    );
    const end = { row: rows[nextRow], column: columns[nextColumn] };
    if (fromEditor && sameCell(end, fromEditor)) return;
    select(extend ? selection?.anchor ?? current : end, end);
    table.current?.rows[nextRow]?.cells[nextColumn]?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
    });
  }

  return {
    bounds,
    selection,
    move,
    clear: () => setRange(null),
    onPointerDownCapture,
    onClickCapture: (event: React.MouseEvent) => {
      if (!suppressClick.current || event.detail === 0) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
