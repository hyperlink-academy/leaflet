import { DragOverlay } from "@dnd-kit/core";
import { createPortal } from "react-dom";

type Rect = { left: number; top: number; right: number; bottom: number };
export type DropEdge = "top" | "bottom" | "left" | "right";
export type DropLine = {
  left: number;
  top: number;
  width: number;
  height: number;
  color: string;
};

export function tableAxisCells(
  table: HTMLTableElement,
  axis: "row" | "column",
  index: number,
) {
  return axis === "row"
    ? Array.from(table.rows[index]?.cells ?? [])
    : Array.from(table.rows, (row) => row.cells.item(index)).filter(
        (cell) => cell !== null,
      );
}

function visibleBounds(table: HTMLTableElement): Rect | null {
  const scrollport = table.closest("[data-table-scrollport]");
  if (!scrollport) return null;
  const viewport = scrollport.getBoundingClientRect();
  const page = table.closest(".pageScrollWrapper")?.getBoundingClientRect();
  return {
    left: Math.max(viewport.left, page?.left ?? 0, 0),
    top: Math.max(viewport.top, page?.top ?? 0, 0),
    right: Math.min(viewport.right, page?.right ?? Infinity, window.innerWidth),
    bottom: Math.min(
      viewport.bottom,
      page?.bottom ?? Infinity,
      window.innerHeight,
    ),
  };
}

// The preview floats above the table, so the in-table drop edge can sit
// underneath it; this line is drawn in the preview's layer instead.
export function measureDropLine(
  cells: readonly HTMLTableCellElement[],
  table: HTMLTableElement,
  edge: DropEdge,
): DropLine | null {
  const bounds = visibleBounds(table);
  if (!bounds || !cells.length) return null;
  const rects = cells.map((cell) => cell.getBoundingClientRect());
  const left = Math.min(...rects.map((rect) => rect.left)) - 1;
  const top = Math.min(...rects.map((rect) => rect.top)) - 1;
  const right = Math.max(...rects.map((rect) => rect.right)) + 1;
  const bottom = Math.max(...rects.map((rect) => rect.bottom)) + 1;
  const line =
    edge === "top" || edge === "bottom"
      ? {
          left,
          right,
          top: edge === "top" ? top : bottom - 2,
          bottom: edge === "top" ? top + 2 : bottom,
        }
      : {
          top,
          bottom,
          left: edge === "left" ? left : right - 2,
          right: edge === "left" ? left + 2 : right,
        };
  const clipped = {
    left: Math.max(line.left, bounds.left),
    top: Math.max(line.top, bounds.top),
    right: Math.min(line.right, bounds.right),
    bottom: Math.min(line.bottom, bounds.bottom),
  };
  if (clipped.right <= clipped.left || clipped.bottom <= clipped.top)
    return null;
  return {
    left: clipped.left,
    top: clipped.top,
    width: clipped.right - clipped.left,
    height: clipped.bottom - clipped.top,
    color: `rgb(${getComputedStyle(table).getPropertyValue("--accent-contrast")})`,
  };
}

export function captureTableDragPreview(
  cells: readonly HTMLTableCellElement[],
  grip: HTMLElement,
  table: HTMLTableElement,
) {
  const bounds = visibleBounds(table);
  if (!bounds) return null;

  const { ownerDocument } = table;
  const tableRect = table.getBoundingClientRect();
  const scale = tableRect.width / table.offsetWidth;
  if (!Number.isFinite(scale) || scale <= 0) return null;

  const visible = cells
    .map((cell) => ({ cell, rect: cell.getBoundingClientRect() }))
    .filter(
      ({ rect }) =>
        rect.right > bounds.left &&
        rect.left < bounds.right &&
        rect.bottom > bounds.top &&
        rect.top < bounds.bottom,
    );
  if (!visible.length) return null;

  const left = Math.max(
    bounds.left,
    Math.min(...visible.map(({ rect }) => rect.left)),
  );
  const top = Math.max(
    bounds.top,
    Math.min(...visible.map(({ rect }) => rect.top)),
  );
  const right = Math.min(
    bounds.right,
    Math.max(...visible.map(({ rect }) => rect.right)),
  );
  const bottom = Math.min(
    bounds.bottom,
    Math.max(...visible.map(({ rect }) => rect.bottom)),
  );
  const origin = grip.getBoundingClientRect();

  const content = ownerDocument.createElement("div");
  content.className =
    "relative origin-top-left overflow-hidden rounded-lg bg-bg-page";
  const theme = getComputedStyle(table);
  Object.assign(content.style, {
    width: `${(right - left) / scale}px`,
    height: `${(bottom - top) / scale}px`,
    transform: `scale(${scale})`,
    fontFamily: theme.fontFamily,
    fontSize: theme.fontSize,
    lineHeight: theme.lineHeight,
    color: theme.color,
  });
  for (const property of [
    "--bg-page",
    "--primary",
    "--accent-contrast",
    "--highlight-1",
    "--highlight-2",
  ]) {
    content.style.setProperty(property, theme.getPropertyValue(property));
  }

  for (const { cell, rect } of visible) {
    const copy = ownerDocument.createElement("div");
    const style = getComputedStyle(cell);
    copy.className =
      "absolute overflow-hidden whitespace-pre-wrap wrap-break-word";
    Object.assign(copy.style, {
      left: `${(rect.left - left) / scale}px`,
      top: `${(rect.top - top) / scale}px`,
      width: `${rect.width / scale}px`,
      height: `${rect.height / scale}px`,
      backgroundColor: style.backgroundColor,
      borderWidth: style.borderWidth,
      borderStyle: style.borderStyle,
      borderColor: style.borderColor,
      padding: style.padding,
      fontWeight: style.fontWeight,
      textAlign: style.textAlign,
    });
    // The visible text can include local edits that have yet to reach the cell fact.
    const body = cell.querySelector("[data-table-cell-content]");
    for (const child of Array.from(body?.childNodes ?? []))
      copy.appendChild(child.cloneNode(true));
    for (const element of copy.querySelectorAll("[id], [contenteditable]")) {
      element.removeAttribute("id");
      element.removeAttribute("contenteditable");
    }
    content.appendChild(copy);
  }

  return {
    content,
    left: left - origin.left,
    top: top - origin.top,
  };
}

export function TableDragPreview({
  preview,
  line,
}: {
  preview: NonNullable<ReturnType<typeof captureTableDragPreview>>;
  line: DropLine | null;
}) {
  return createPortal(
    <div
      inert
      aria-hidden
      className="pointer-events-none fixed inset-0 z-50 [clip-path:inset(0)]"
    >
      {/* The overlay retains the grip's rectangle for collision detection. */}
      <DragOverlay dropAnimation={null}>
        <div
          data-table-drag-preview=""
          className="absolute origin-top-left scale-[1.02] opacity-90 drop-shadow-md"
          style={{ left: preview.left, top: preview.top }}
          ref={(node) => {
            if (node && node.firstChild !== preview.content)
              node.replaceChildren(preview.content);
          }}
        />
      </DragOverlay>
      {line && (
        <div
          className="absolute z-1"
          style={{
            left: line.left,
            top: line.top,
            width: line.width,
            height: line.height,
            backgroundColor: line.color,
          }}
        />
      )}
    </div>,
    preview.content.ownerDocument.body,
  );
}
