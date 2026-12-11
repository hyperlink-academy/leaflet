import { DragOverlay } from "@dnd-kit/core";
import { createPortal } from "react-dom";

export function captureTableDragPreview(
  cells: readonly HTMLTableCellElement[],
  grip: HTMLElement,
  table: HTMLTableElement,
) {
  const scrollport = table.closest("[data-table-scrollport]");
  if (!scrollport) return null;

  const { ownerDocument } = table;
  const viewport = scrollport.getBoundingClientRect();
  const page = table.closest(".pageScrollWrapper")?.getBoundingClientRect();
  const tableRect = table.getBoundingClientRect();
  const scale = tableRect.width / table.offsetWidth;
  if (!Number.isFinite(scale) || scale <= 0) return null;

  const bounds = {
    left: Math.max(viewport.left, page?.left ?? 0, 0),
    top: Math.max(viewport.top, page?.top ?? 0, 0),
    right: Math.min(viewport.right, page?.right ?? Infinity, window.innerWidth),
    bottom: Math.min(
      viewport.bottom,
      page?.bottom ?? Infinity,
      window.innerHeight,
    ),
  };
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
}: {
  preview: NonNullable<ReturnType<typeof captureTableDragPreview>>;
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
    </div>,
    preview.content.ownerDocument.body,
  );
}
