"use client";

import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import type { EditorView } from "prosemirror-view";
import { v7 } from "uuid";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { RenderYJSFragment } from "../TextBlock/RenderYJSFragment";
import { cursorColors } from "../TextBlock/collabCursor";
import { useStaleClient } from "../TextBlock/schemaVersion";
import { flushPendingTextWrites } from "../TextBlock/useCollabText";
import { BlockLayout, type BlockProps } from "../Block";
import { useReplicache } from "src/replicache";
import {
  MAX_TABLE_CELLS,
  tableCellHasContent,
  validTableSize,
} from "src/replicache/table";
import { applyTableGridPaste } from "src/utils/paste/applyTableGridPaste";
import { scanIndex } from "src/replicache/utils";
import { useTableSnapshot, type CellSnapshot } from "./useTableSnapshot";
import { BlockSettings } from "../SettingsTriggerButton";
import { ToggleWithLabel } from "components/Toggle";
import { TableScrollArea } from "components/TableScrollArea";
import { tableCellWidthSample } from "src/utils/tableCellWidthSample";
import { yjsUpdateToPlaintext } from "src/utils/yjsFragmentToString";
import { hasNativeTextSelection } from "src/utils/prosemirror/hasNativeTextSelection";
import { MoreOptionsTiny } from "components/Icons/MoreOptionsTiny";
import { focusBlock } from "src/utils/focusBlock";
import { useEntitySetContext } from "components/EntitySetProvider";
import { useUIState } from "src/useUIState";
import { useToaster } from "components/Toast";
import {
  Menu,
  MenuItem,
  MenuSeparator,
  RadioMenuGroup,
  RadioMenuItem,
} from "components/Menu";
import { focusPage } from "src/utils/focusPage";
import { isBlockGroup, pageOfParent } from "src/utils/blockGroups";
import { safeLink, type TableGrid } from "src/utils/paste/tableClipboard";
import { useLinkPopoverStore } from "components/LinkPopover";
import {
  TableCellEditor,
  type CellCaret,
  type NavigateCell,
} from "./TableCellEditor";
import { focusTableCell, usePendingTableFocus } from "./pendingFocus";
import { useTablePresence } from "./useTablePresence";
import {
  captureTableDragPreview,
  measureDropLine,
  tableAxisCells,
  TableDragPreview,
  type DropLine,
} from "./TableDragPreview";
import {
  useEditorCommentDraftStore,
  useEditorCommentSheetStore,
} from "components/EditorComments/editorCommentStores";

import { useTableCellRange, type CellAddress } from "./useTableCellRange";
import { runTableRangeAction } from "./tableRangeActions";

type Address = CellAddress & { caret?: CellCaret };
type Axis = "row" | "column";
type AxisTarget = { axis: Axis; entity: string };
const menuClass =
  "min-w-44 max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto";
const newAxis = () => ({ entityID: v7(), factID: v7() });

const CellText = memo(function CellText({
  value,
  comments,
}: {
  value: string;
  comments?: string;
}) {
  return (
    <RenderYJSFragment
      value={value}
      wrapper={null}
      renderComments={!!comments}
      commentIDs={comments ? new Set(comments.split(" ")) : undefined}
    />
  );
});

function TableCell(props: {
  cell?: CellSnapshot;
  table: string;
  caret?: Address["caret"];
  columnHandle?: React.ReactNode;
  label: string;
  pageID: string;
  header: boolean;
  active: boolean;
  rangeSelected: boolean;
  alignment?: string;
  dragSource: boolean;
  remoteHue?: number;
  openComment: (id: string) => void;
  canvas: boolean;
  editable: boolean;
  editorRef: React.RefObject<EditorView | null>;
  activate: (caret: CellCaret) => void;
  navigate: NavigateCell;
  paste: (grid: TableGrid | "too-large") => void;
}) {
  const { id: cell, text } = props.cell ?? {};
  const widthSample = useMemo(
    () => (text ? tableCellWidthSample(yjsUpdateToPlaintext(text)) : undefined),
    [text],
  );
  const Tag = props.header ? "th" : "td";
  function linkAt(target: EventTarget) {
    return target instanceof Element
      ? target.closest<HTMLAnchorElement>("a[href]:not(.mention)")
      : null;
  }

  function openLinkPopover(
    event: React.MouseEvent,
    anchor: HTMLAnchorElement,
    href: string,
  ) {
    if (!cell) return;
    if (!props.active) {
      const content = anchor.closest("[data-table-cell-content]");
      if (!content) return;
      // The static renderer can split a link at formatting boundaries. Map
      // its text offset into the live editor instead of pairing anchor indices.
      const textOffset = (root: Element, node: Node) => {
        const range = document.createRange();
        range.selectNodeContents(root);
        range.setEndBefore(node);
        return range.toString().length;
      };
      const offset = textOffset(content, anchor);
      flushSync(() =>
        props.activate({
          type: "point",
          left: event.clientX,
          top: event.clientY,
        }),
      );
      const editor = props.editorRef.current?.dom;
      if (!editor || editor.dataset.tableCellId !== cell) return;
      const liveAnchor = Array.from(
        editor.querySelectorAll<HTMLAnchorElement>("a[href]"),
      ).find((link) => {
        if (link.getAttribute("href") !== href) return false;
        const start = textOffset(editor, link);
        return (
          offset >= start && offset < start + (link.textContent?.length ?? 0)
        );
      });
      if (!liveAnchor) return;
      anchor = liveAnchor;
    }
    useLinkPopoverStore.getState().open(href, anchor, cell, props.pageID);
  }

  function sheetComment(event: React.MouseEvent) {
    if (
      !props.editable ||
      event.shiftKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.button !== 0
    )
      return;
    const anchor = (event.target as Element).closest<HTMLElement>(
      ".comment-anchor",
    );
    if (
      anchor &&
      (props.canvas || !window.matchMedia("(min-width: 1280px)").matches)
    )
      return anchor.dataset.commentId?.split(" ")[0];
  }
  return (
    <Tag
      scope={props.header ? "col" : undefined}
      data-table-drag-source={props.dragSource ? "" : undefined}
      data-table-cell-selected={props.rangeSelected ? "" : undefined}
      data-table-width-sample={widthSample}
      className={`relative min-w-[6em] max-w-[24em] px-2 py-1.5 align-top wrap-break-word whitespace-pre-wrap ${props.header ? "font-semibold bg-[var(--accent-light)]" : ""}`}
      style={{
        boxShadow:
          !props.active && props.remoteHue !== undefined
            ? `inset 0 0 0 2px ${cursorColors(props.remoteHue).color}`
            : undefined,
        textAlign:
          props.alignment === "right" || props.alignment === "center"
            ? props.alignment
            : "left",
      }}
      onPointerDown={(e) => {
        if (
          e.button !== 0 ||
          e.pointerType === "touch" ||
          !props.editable ||
          e.shiftKey ||
          props.active ||
          sheetComment(e) ||
          linkAt(e.target) ||
          (e.target as Element).closest("button")
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        flushSync(() =>
          props.activate({ type: "point", left: e.clientX, top: e.clientY }),
        );
      }}
      onMouseDown={(e) => {
        if (!props.editable || e.shiftKey) return;
        e.stopPropagation();
        // A tap's compatibility mousedown must not focus the table frame
        // before the click can focus the cell editor.
        if (!props.active && !(e.target as Element).closest("button"))
          e.preventDefault();
      }}
      onClick={(e) => {
        // A tap on commented link text opens the thread, not the link.
        const comment = sheetComment(e);
        const anchor = props.editable && !comment ? linkAt(e.target) : null;
        if (anchor) {
          e.preventDefault();
          e.stopPropagation();
          const href = anchor.getAttribute("href");
          if (!href || !safeLink(href) || e.shiftKey) return;
          if (e.metaKey || e.ctrlKey) {
            useLinkPopoverStore.getState().close();
            window.open(anchor.href, "_blank", "noopener,noreferrer");
          } else if (
            e.detail <= 1 &&
            !hasNativeTextSelection(e.currentTarget)
          ) {
            openLinkPopover(e, anchor, href);
          }
          return;
        }
        const editor = props.active ? props.editorRef.current?.dom : null;
        if (editor && (e.detail > 1 || hasNativeTextSelection(editor))) return;
        if (comment) {
          e.preventDefault();
          e.stopPropagation();
          props.openComment(comment);
          return;
        }
        if (
          props.editable &&
          !props.active &&
          !e.shiftKey &&
          !(e.target as Element).closest("button")
        ) {
          e.preventDefault();
          flushSync(() =>
            props.activate({ type: "point", left: e.clientX, top: e.clientY }),
          );
        }
      }}
    >
      {props.columnHandle && (
        <div className="pointer-events-none absolute left-1/2 top-0 z-10 -translate-x-1/2 -translate-y-1/2">
          {props.columnHandle}
        </div>
      )}
      {props.rangeSelected && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-3 bg-accent-contrast/15 ring-1 ring-inset ring-accent-contrast [border-radius:inherit]"
        />
      )}
      {props.active && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-3 border-2 border-accent-contrast [border-radius:inherit]"
        />
      )}
      {cell && props.active && props.editable ? (
        <TableCellEditor
          cell={cell}
          table={props.table}
          caret={props.caret}
          label={props.label}
          comments={props.cell?.comments}
          onNavigate={props.navigate}
          onPaste={props.paste}
          editorRef={props.editorRef}
        />
      ) : (
        <div className="min-h-5" data-table-cell-content>
          {text ? (
            <CellText
              value={text}
              comments={props.editable ? props.cell?.comments : undefined}
            />
          ) : (
            <span aria-hidden>&nbsp;</span>
          )}
        </div>
      )}
    </Tag>
  );
}

export function TableBlock(
  props: BlockProps & {
    preview?: boolean;
    areYouSure?: boolean;
    setAreYouSure?: (value: boolean) => void;
  },
) {
  const table = props.entityID;
  const { rows, columns, cells, alignments, header, striped, borders, loaded } =
    useTableSnapshot(table);
  const presence = useTablePresence(cells, !props.preview);
  const stale = useStaleClient((s) => s.stale);
  const { permissions, set } = useEntitySetContext();
  const { rep, undoManager } = useReplicache();
  const [active, setActive] = useState<Address | null>(null);
  const [context, setContext] = useState<Address | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const editorRef = useRef<EditorView | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const tableElement = useRef<HTMLTableElement>(null);
  const [rowGripLayer, setRowGripLayer] = useState<HTMLDivElement | null>(null);
  const [rowGripPositions, setRowGripPositions] = useState<number[]>([]);
  const rowOrder = rows.join(" ");
  const [widthLock, setWidthLock] = useState<{
    columns: string;
    width: number;
    widths: number[];
  } | null>(null);
  const columnOrder = columns.join(" ");
  const toast = useToaster();
  const selected = useUIState(
    (s) =>
      s.selectedBlocks.length === 1 && s.selectedBlocks[0]?.entityID === table,
  );
  const editable = permissions.write && !props.preview && !stale;
  useLayoutEffect(() => {
    const element = tableElement.current;
    if (!element || !editable || !selected) return;
    // Only row geometry moves the grips. Horizontal scrolling stays native.
    const measure = () => {
      const centers = Array.from(
        element.rows,
        (row) => row.offsetTop + row.offsetHeight / 2,
      );
      setRowGripPositions((previous) =>
        previous.length === centers.length &&
        centers.every((center, index) => center === previous[index])
          ? previous
          : centers,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const row of element.rows) observer.observe(row);
    return () => observer.disconnect();
  }, [editable, selected, rowOrder, header]);
  const activeRow = active ? rows.indexOf(active.row) : -1;
  const activeColumn = active ? columns.indexOf(active.column) : -1;
  const contextRow =
    context && rows.includes(context.row) ? context.row : rows[0];
  const contextColumn =
    context && columns.includes(context.column) ? context.column : columns[0];
  const cellRange = useTableCellRange({
    table: tableElement,
    rows,
    columns,
    editable: editable && !!rep,
    enabled: editable && !!rep && selected,
    context: { row: contextRow, column: contextColumn },
    onSelect: (end) => {
      setContext(end);
      setActive(null);
      frame.current?.focus({ preventScroll: true });
    },
  });
  const locked =
    (active || cellRange.selection) && widthLock?.columns === columnOrder
      ? widthLock
      : null;

  const rangeActionPending = useRef(false);
  function rangeAction(action: "copy" | "cut" | "clear") {
    const bounds = cellRange.bounds;
    if (!rep || !bounds || rangeActionPending.current) return;
    rangeActionPending.current = true;
    void runTableRangeAction(
      rep,
      undoManager,
      action,
      table,
      rows.slice(bounds.top, bounds.bottom + 1),
      columns.slice(bounds.left, bounds.right + 1),
    )
      .catch(() =>
        toast({
          type: "error",
          content: {
            copy: "Could not copy the selected cells.",
            cut: "Could not cut the selected cells.",
            clear: "Could not clear the selected cells.",
          }[action],
        }),
      )
      .finally(() => {
        rangeActionPending.current = false;
      });
  }

  const [dragged, setDragged] = useState<AxisTarget | null>(null);
  const [destination, setDestination] = useState<AxisTarget | null>(null);
  const [dragPreview, setDragPreview] =
    useState<ReturnType<typeof captureTableDragPreview>>(null);
  const dragEntries = dragged?.axis === "row" ? rows : columns;
  const dropEdge =
    dragged && destination && dragged.entity !== destination.entity
      ? dragEntries.indexOf(dragged.entity) <
        dragEntries.indexOf(destination.entity)
        ? dragged.axis === "row"
          ? "bottom"
          : "right"
        : dragged.axis === "row"
          ? "top"
          : "left"
      : undefined;
  const [dropLine, setDropLine] = useState<DropLine | null>(null);
  useLayoutEffect(() => {
    const element = tableElement.current;
    const entries = destination?.axis === "row" ? rows : columns;
    const index = destination ? entries.indexOf(destination.entity) : -1;
    if (!dragPreview || !destination || !dropEdge || !element || index === -1) {
      setDropLine(null);
      return;
    }
    const measure = () =>
      setDropLine(
        measureDropLine(
          tableAxisCells(element, destination.axis, index),
          element,
          dropEdge,
        ),
      );
    measure();
    window.addEventListener("scroll", measure, true);
    return () => window.removeEventListener("scroll", measure, true);
  }, [dragPreview, destination, dropEdge, rows, columns]);

  function clearDrag() {
    setDragged(null);
    setDestination(null);
    setDragPreview(null);
  }
  const target = { table, permission_set: set };

  function activate(address: Address) {
    if (!rep || !editable) return;
    const element = tableElement.current;
    const firstRow = element?.rows[0];
    if (
      !locked &&
      element?.offsetWidth &&
      firstRow?.cells.length === columns.length
    ) {
      setWidthLock({
        columns: columnOrder,
        width: element.offsetWidth,
        widths: Array.from(firstRow.cells, (cell) => cell.offsetWidth),
      });
    }
    useUIState.getState().focusAndSelectBlock(props);
    cellRange.clear();
    setContext(address);
    setActive(address);
  }

  useEffect(() => {
    const element = frame.current;
    if (!element || !locked || typeof ResizeObserver === "undefined") return;
    const width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== width) setWidthLock(null);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [locked]);

  const pendingFocus = usePendingTableFocus((s) => s[table]);
  useEffect(() => {
    if (!pendingFocus || !selected || !editable || !rep) return;
    let address: Address | undefined;
    if ("row" in pendingFocus) {
      if (
        rows.includes(pendingFocus.row) &&
        columns.includes(pendingFocus.column)
      )
        address = pendingFocus;
    } else if ("axis" in pendingFocus) {
      const { axis, entity } = pendingFocus;
      if (axis === "row" && rows.includes(entity)) {
        const column =
          columns.find(
            (id) => !tableCellHasContent(cells[entity]?.[id]?.text),
          ) ?? columns[0];
        if (column) address = { row: entity, column };
      } else if (axis === "column" && columns.includes(entity)) {
        const row =
          rows.find((id) => !tableCellHasContent(cells[id]?.[entity]?.text)) ??
          rows[0];
        if (row) address = { row, column: entity };
      }
    } else {
      const last = pendingFocus.type === "bottom";
      const row = last ? rows.at(-1) : rows[0];
      const tableRows = tableElement.current?.rows;
      const edgeRow = tableRows?.[last ? tableRows.length - 1 : 0];
      const index = Array.from(edgeRow?.cells ?? []).findIndex(
        (cell) => pendingFocus.left < cell.getBoundingClientRect().right,
      );
      const column = index < 0 ? columns.at(-1) : columns[index];
      if (row && column) address = { row, column, caret: pendingFocus };
    }
    if (!address) return;
    focusTableCell(table, undefined);
    activate(address);
  }, [pendingFocus, selected, editable, rep, rows, columns, cells]);

  useEffect(() => {
    if (!selected || !editable) setActive(null);
  }, [selected, editable]);

  useEffect(() => {
    if (
      active &&
      (activeRow < 0 || activeColumn < 0) &&
      rows[0] &&
      columns[0]
    ) {
      activate({
        row: rows[Math.max(0, activeRow)],
        column: columns[Math.max(0, activeColumn)],
      });
    }
  }, [active, activeRow, activeColumn, rows[0], columns[0]]);

  const overLimit = () =>
    toast({
      type: "error",
      content: `Tables can have up to ${MAX_TABLE_CELLS.toLocaleString()} cells.`,
    });
  async function add(
    axis: Axis,
    anchor?: string,
    placement: "after" | "before" | "duplicate" = "after",
    focusColumn?: string,
  ) {
    if (!rep) return;
    if (
      !validTableSize(
        rows.length + Number(axis === "row"),
        columns.length + Number(axis === "column"),
      )
    ) {
      overLimit();
      return;
    }
    const item = newAxis();
    await flushPendingTextWrites();
    await undoManager.withUndoGroup(() =>
      rep.mutate.editTableAxis({
        ...target,
        axis,
        change: { type: "add", item, [placement]: anchor },
      }),
    );
    const added = await rep.query(async (tx) =>
      (await scanIndex(tx).eav(table, `table/${axis}`)).some(
        (fact) => fact.data.value === item.entityID,
      ),
    );
    if (!added) return;
    focusTableCell(
      table,
      placement === "duplicate"
        ? {
            row: axis === "row" ? item.entityID : contextRow,
            column: axis === "column" ? item.entityID : contextColumn,
          }
        : focusColumn
          ? { row: item.entityID, column: focusColumn }
          : { axis, entity: item.entityID },
    );
  }

  async function remove(axis: Axis, entity: string, onlyIfEmpty?: true) {
    if (!rep) return;
    const entries = axis === "row" ? rows : columns;
    const i = entries.indexOf(entity);
    if (i < 0 || entries.length === 1) return;
    const replacement = entries[i + 1] ?? entries[i - 1];
    await flushPendingTextWrites();
    await undoManager.withUndoGroup(() =>
      rep.mutate.editTableAxis({
        ...target,
        axis,
        change: { type: "delete", entity, ...(onlyIfEmpty && { onlyIfEmpty }) },
      }),
    );
    if (onlyIfEmpty) {
      const stillExists = await rep.query(async (tx) =>
        (await scanIndex(tx).eav(table, "table/row")).some(
          (fact) => fact.data.value === entity,
        ),
      );
      if (
        stillExists ||
        useUIState.getState().focusedEntity?.entityID !== table
      )
        return;
    }
    activate({
      row: axis === "row" ? replacement : contextRow,
      column: axis === "column" ? replacement : contextColumn,
    });
  }

  async function move(axis: Axis, entity: string, destination: string) {
    if (!rep || entity === destination) return;
    await undoManager.withUndoGroup(() =>
      rep.mutate.editTableAxis({
        ...target,
        axis,
        change: { type: "move", entity, target: destination },
      }),
    );
  }

  const navigate: NavigateCell = (direction, extend) => {
    if (direction === "Escape") {
      setActive(null);
      frame.current?.focus();
      return true;
    }
    if (activeRow < 0 || activeColumn < 0) return false;
    if (extend && active) {
      cellRange.move(direction, true, active);
      return true;
    }
    if (direction === "Delete") {
      const row = rows[activeRow];
      if (
        !rep ||
        !loaded ||
        rows.length <= 1 ||
        columns.some((column, index) => {
          const cell = cells[row]?.[column];
          return (
            cell?.comments ||
            (index !== activeColumn && tableCellHasContent(cell?.text))
          );
        })
      )
        return false;
      void remove("row", row, true);
      return true;
    }
    if (direction === "Enter") {
      const row = rows[activeRow + 1];
      if (row) activate({ row, column: columns[activeColumn] });
      else void add("row", undefined, "after", columns[activeColumn]);
      return true;
    }
    if (direction === "ArrowUp" || direction === "ArrowDown") {
      const up = direction === "ArrowUp";
      const view = editorRef.current;
      const left = view?.coordsAtPos(view.state.selection.head).left ?? 0;
      const row = rows[activeRow + (up ? -1 : 1)];
      if (row)
        activate({
          row,
          column: columns[activeColumn],
          caret: { type: up ? "bottom" : "top", left },
        });
      else return exitToNeighbor(up, left);
      return true;
    }
    const backward = direction === "Shift-Tab" || direction === "ArrowLeft";
    const index =
      activeRow * columns.length + activeColumn + (backward ? -1 : 1);
    if (index < 0) return direction === "ArrowLeft" && exitToNeighbor(true);
    if (index >= rows.length * columns.length) {
      if (direction === "Tab") void add("row");
      else return exitToNeighbor(false);
      return true;
    }
    void activate({
      row: rows[Math.floor(index / columns.length)],
      column: columns[index % columns.length],
      caret: direction === "ArrowLeft" ? "end" : "start",
    });
    return true;
  };

  function exitToNeighbor(previous: boolean, left?: number) {
    const block = previous ? props.previousBlock : props.nextBlock;
    if (!block) return false;
    focusBlock(block, {
      type: previous ? "bottom" : "top",
      left: left ?? editorRef.current?.dom.getBoundingClientRect().left ?? 0,
    });
    return true;
  }

  async function paste(grid: TableGrid | "too-large") {
    if (!rep || !active) return;
    if (grid === "too-large") {
      overLimit();
      return;
    }
    const extraRows = Math.max(0, activeRow + grid.values.length - rows.length);
    const extraColumns = Math.max(
      0,
      activeColumn + grid.values[0].length - columns.length,
    );
    if (
      (extraRows || extraColumns) &&
      !validTableSize(rows.length + extraRows, columns.length + extraColumns)
    ) {
      overLimit();
      return;
    }
    await flushPendingTextWrites();
    await applyTableGridPaste(rep, undoManager, {
      ...target,
      ...active,
      values: grid.values,
      extraRows: Array.from({ length: extraRows }, newAxis),
      extraColumns: Array.from({ length: extraColumns }, newAxis),
    });
  }

  const shift = (axis: Axis, entity: string, offset: number) => {
    const entries = axis === "row" ? rows : columns;
    const from = entries.indexOf(entity);
    const destination = from + offset;
    const first = axis === "row" && header ? 1 : 0;
    return {
      disabled:
        from < first || destination < first || destination >= entries.length,
      onSelect: () => void move(axis, entity, entries[destination]),
    };
  };

  function axisHandle(axis: Axis, entity: string, index: number) {
    const isRow = axis === "row";
    const entries = isRow ? rows : columns;
    const pinned = isRow && header && index === 0;
    const addBeside = (placement: "before" | "after" | "duplicate") =>
      void add(axis, entity, placement);
    return (
      <AxisHandle
        axis={axis}
        entity={entity}
        label={`${isRow ? "Row" : "Column"} ${index + 1} options`}
        pinned={pinned}
        visible={entity === (isRow ? contextRow : contextColumn)}
        dragging={!!dragged}
      >
        <MenuItem disabled={pinned} onSelect={() => addBeside("before")}>
          {isRow ? "Add row above" : "Add column to the left"}
        </MenuItem>
        <MenuItem onSelect={() => addBeside("after")}>
          {isRow ? "Add row below" : "Add column to the right"}
        </MenuItem>
        <MenuItem {...shift(axis, entity, -1)}>
          {isRow ? "Move row up" : "Move column left"}
        </MenuItem>
        <MenuItem {...shift(axis, entity, 1)}>
          {isRow ? "Move row down" : "Move column right"}
        </MenuItem>
        {!isRow && (
          <>
            <MenuSeparator />
            <RadioMenuGroup
              value={alignments[index] ?? "left"}
              onValueChange={(alignment) => {
                if (
                  !rep ||
                  (alignment !== "left" &&
                    alignment !== "center" &&
                    alignment !== "right")
                )
                  return;
                void undoManager.withUndoGroup(() =>
                  rep.mutate.setTableColumnAlignment({
                    table,
                    column: entity,
                    alignment,
                  }),
                );
              }}
            >
              <RadioMenuItem
                value="left"
                selected={alignments[index] === "left"}
              >
                Align left
              </RadioMenuItem>
              <RadioMenuItem
                value="center"
                selected={alignments[index] === "center"}
              >
                Align center
              </RadioMenuItem>
              <RadioMenuItem
                value="right"
                selected={alignments[index] === "right"}
              >
                Align right
              </RadioMenuItem>
            </RadioMenuGroup>
          </>
        )}
        <MenuSeparator />
        <MenuItem onSelect={() => addBeside("duplicate")}>
          {isRow ? "Duplicate row" : "Duplicate column"}
        </MenuItem>
        <MenuItem
          disabled={entries.length <= 1}
          onSelect={() => void remove(axis, entity)}
        >
          {isRow ? "Delete row" : "Delete column"}
        </MenuItem>
      </AxisHandle>
    );
  }

  const renderRow = (row: string, rowIndex: number, headerRow: boolean) => (
    <TableRow
      key={row}
      table={table}
      pageID={pageOfParent(props.parent)}
      cells={cells[row] ?? {}}
      presence={presence}
      loaded={loaded}
      rowIndex={rowIndex}
      selectedColumns={
        cellRange.bounds &&
        rowIndex >= cellRange.bounds.top &&
        rowIndex <= cellRange.bounds.bottom
          ? cellRange.bounds
          : undefined
      }
      columns={columns}
      alignments={alignments}
      header={headerRow}
      dragSource={
        dragPreview && dragged?.axis === "row" && dragged.entity === row
          ? true
          : dragPreview && dragged?.axis === "column"
            ? dragged.entity
            : undefined
      }
      editable={editable}
      currentColumn={active?.row === row ? active.column : undefined}
      caret={active?.row === row ? active.caret : undefined}
      editorRef={editorRef}
      openComment={(id) =>
        useEditorCommentSheetStore
          .getState()
          .openSheet(pageOfParent(props.parent), id)
      }
      canvas={props.pageType === "canvas" || isBlockGroup(props.parent)}
      navigate={navigate}
      paste={(grid) => void paste(grid)}
      activate={(column, caret) => activate({ row, column, caret })}
      ensure={(column) => {
        if (rep)
          void undoManager.withUndoGroup(() =>
            rep.mutate.ensureTableCell({ ...target, row, column }),
          );
      }}
      columnHandle={
        rowIndex === 0 && editable && selected
          ? (column, i) => axisHandle("column", column, i)
          : undefined
      }
    />
  );

  return (
    <BlockLayout
      isSelected={selected && !props.preview}
      areYouSure={props.areYouSure}
      setAreYouSure={props.setAreYouSure}
      className="min-w-0 overflow-visible! p-0! border-transparent! outline-none!"
      optionsClassName="top-auto! bottom-[calc(100%+2px)]"
      extraOptions={
        editable &&
        rep && (
          <BlockSettings label="Table">
            <ToggleWithLabel
              label="Header row"
              toggle={header}
              onToggle={() =>
                void undoManager.withUndoGroup(() =>
                  rep.mutate.assertFact({
                    entity: table,
                    attribute: "table/header-row",
                    data: { type: "boolean", value: !header },
                  }),
                )
              }
            />
            <ToggleWithLabel
              label="Borders"
              toggle={borders}
              onToggle={() =>
                void undoManager.withUndoGroup(() =>
                  rep.mutate.assertFact({
                    entity: table,
                    attribute: "table/borders",
                    data: { type: "boolean", value: !borders },
                  }),
                )
              }
            />
            <ToggleWithLabel
              label="Striped rows"
              toggle={striped}
              onToggle={() =>
                void undoManager.withUndoGroup(() =>
                  rep.mutate.assertFact({
                    entity: table,
                    attribute: "table/style",
                    data: {
                      type: "table-style-union",
                      value: striped ? "default" : "striped",
                    },
                  }),
                )
              }
            />
          </BlockSettings>
        )
      }
    >
      <div
        className="relative flow-root w-full min-w-0"
        ref={frame}
        tabIndex={editable ? 0 : undefined}
        data-table-block
        data-table-axis-dragging={dragged ? "" : undefined}
        onFocus={(e) => {
          if (editable && e.target === e.currentTarget)
            useUIState.getState().focusAndSelectBlock(props);
        }}
        onPointerDownCapture={cellRange.onPointerDownCapture}
        onClickCapture={cellRange.onClickCapture}
        onCopy={(e) => {
          if (!cellRange.selection || e.target !== frame.current) return;
          e.preventDefault();
          e.stopPropagation();
          rangeAction("copy");
        }}
        onCut={(e) => {
          if (!cellRange.selection || e.target !== frame.current) return;
          e.preventDefault();
          e.stopPropagation();
          rangeAction("cut");
        }}
        onBlur={(e) => {
          if (e.target === e.currentTarget && e.relatedTarget)
            cellRange.clear();
          const draft = useEditorCommentDraftStore.getState().draft;
          const { anchorElement } = useLinkPopoverStore.getState();
          if (
            anchorElement &&
            e.currentTarget.contains(anchorElement) &&
            e.relatedTarget instanceof Element &&
            e.relatedTarget.closest(".link-popover")
          )
            return;
          if (
            draft?.blockID &&
            draft.blockID === editorRef.current?.dom.dataset.tableCellId
          )
            return;
          // Focus leaving for nowhere (a window switch, a click on unfocusable
          // space) keeps the cell; selecting elsewhere deactivates it.
          if (
            !e.relatedTarget ||
            e.currentTarget.contains(e.relatedTarget) ||
            (e.relatedTarget instanceof Element &&
              e.relatedTarget.closest(".toolbar"))
          )
            return;
          setActive(null);
          cellRange.clear();
        }}
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.target !== frame.current) return;
          const range = cellRange.selection;
          const modifier = e.metaKey || e.ctrlKey || e.altKey;
          const arrows = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
          const trap = () => {
            e.preventDefault();
            e.stopPropagation();
          };
          if (
            editable &&
            selected &&
            !modifier &&
            arrows.includes(e.key) &&
            (range || e.shiftKey)
          ) {
            trap();
            cellRange.move(e.key, e.shiftKey);
            return;
          }
          if (range) {
            if (e.key === "Escape") {
              trap();
              cellRange.clear();
              return;
            }
            if (!modifier && (e.key === "Backspace" || e.key === "Delete")) {
              trap();
              if (!e.repeat) rangeAction("clear");
              return;
            }
            const key = e.key.toLowerCase();
            if (
              (e.metaKey || e.ctrlKey) &&
              !e.altKey &&
              !e.shiftKey &&
              (key === "c" || key === "x")
            ) {
              trap();
              if (!e.repeat) rangeAction(key === "c" ? "copy" : "cut");
              return;
            }
            if (!modifier && (e.key === "Enter" || e.key === "F2")) {
              trap();
              activate(range.end);
              return;
            }
          }
          if (e.key === "Escape" && rep) {
            e.stopPropagation();
            setActive(null);
            useUIState.getState().setSelectedBlocks([]);
            void focusPage(pageOfParent(props.parent), rep);
            frame.current?.blur();
          } else if (e.key === "F2" && rows[0] && columns[0]) {
            e.preventDefault();
            void activate({ row: contextRow, column: contextColumn });
          }
        }}
      >
        <TableScrollArea
          columnGripInset={editable}
          selected={selected && !props.preview}
        >
          <DndContext
            sensors={sensors}
            collisionDetection={(args) => {
              const bounds = frame.current
                ?.querySelector("[data-table-scrollport]")
                ?.getBoundingClientRect();
              const pointer = args.pointerCoordinates;
              if (
                pointer &&
                bounds &&
                (pointer.x <
                  Math.min(
                    bounds.left,
                    args.active.rect.current.initial?.left ?? bounds.left,
                  ) ||
                  pointer.x > bounds.right ||
                  pointer.y < bounds.top ||
                  pointer.y > bounds.bottom)
              )
                return [];
              return closestCenter({
                ...args,
                droppableContainers: args.droppableContainers.filter(
                  (target) =>
                    target.data.current?.axis ===
                    args.active.data.current?.axis,
                ),
              });
            }}
            onDragStart={({ active, activatorEvent }) => {
              const source = active.data.current as AxisTarget | undefined;
              if (!source) return;
              setDragged(source);
              const element = tableElement.current;
              const origin = activatorEvent.target;
              const grip =
                origin instanceof Element
                  ? origin.closest<HTMLElement>('[data-draggable="table-axis"]')
                  : null;
              if (!element || !grip) return;
              const index = (source.axis === "row" ? rows : columns).indexOf(
                source.entity,
              );
              if (index === -1) return;
              setDragPreview(
                captureTableDragPreview(
                  tableAxisCells(element, source.axis, index),
                  grip,
                  element,
                ),
              );
            }}
            onDragOver={({ over }) =>
              setDestination((over?.data.current as AxisTarget) ?? null)
            }
            onDragCancel={clearDrag}
            onDragEnd={({ active, over }) => {
              clearDrag();
              const from = active.data.current;
              const to = over?.data.current;
              if (from && to && from.axis === to.axis)
                void move(from.axis, from.entity, to.entity);
            }}
          >
            <table
              ref={tableElement}
              className={`leaflet-table relative ${locked ? "table-fixed" : "w-full table-auto"}`}
              style={locked ? { width: locked.width } : undefined}
              data-bordered={borders}
              data-striped={striped}
            >
              {locked && (
                <colgroup>
                  {columns.map((column, i) => (
                    <col key={column} style={{ width: locked.widths[i] }} />
                  ))}
                </colgroup>
              )}
              {header && <thead>{renderRow(rows[0], 0, true)}</thead>}
              {rows.length > Number(header) && (
                <tbody>
                  {rows
                    .slice(Number(header))
                    .map((row, i) => renderRow(row, i + Number(header), false))}
                </tbody>
              )}
            </table>
            {dragPreview && (
              <TableDragPreview preview={dragPreview} line={dropLine} />
            )}
            {editable &&
              selected &&
              rowGripLayer &&
              createPortal(
                rows.map((row, index) => (
                  <div
                    key={row}
                    className="absolute left-0 -translate-x-1/2 -translate-y-1/2"
                    style={{ top: rowGripPositions[index] }}
                  >
                    {axisHandle("row", row, index)}
                  </div>
                )),
                rowGripLayer,
              )}
          </DndContext>
        </TableScrollArea>
        {editable && (
          <div
            ref={setRowGripLayer}
            data-table-row-grips=""
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-0"
          />
        )}
      </div>
    </BlockLayout>
  );
}

function TableRow(props: {
  table: string;
  pageID: string;
  cells: Record<string, CellSnapshot>;
  presence?: ReadonlyMap<string, number>;
  loaded: boolean;
  columnHandle?: (column: string, index: number) => React.ReactNode;
  rowIndex: number;
  selectedColumns?: { left: number; right: number };
  columns: readonly string[];
  alignments: readonly string[];
  header: boolean;
  dragSource?: true | string;
  editable: boolean;
  currentColumn?: string;
  caret?: Address["caret"];
  editorRef: React.RefObject<EditorView | null>;
  openComment: (id: string) => void;
  canvas: boolean;
  navigate: NavigateCell;
  paste: (grid: TableGrid | "too-large") => void;
  activate: (column: string, caret: CellCaret) => void;
  ensure: (column: string) => void;
}) {
  const { currentColumn, cells } = props;
  const repairing = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      !props.editable ||
      !currentColumn ||
      !props.loaded ||
      cells[currentColumn]
    ) {
      repairing.current = undefined;
      return;
    }
    if (repairing.current === currentColumn) return;
    repairing.current = currentColumn;
    props.ensure(currentColumn);
  }, [currentColumn, cells, props]);
  return (
    <tr>
      {props.columns.map((column, i) => (
        <TableCell
          key={column}
          table={props.table}
          pageID={props.pageID}
          cell={cells[column]}
          remoteHue={cells[column] && props.presence?.get(cells[column].id)}
          columnHandle={props.columnHandle?.(column, i)}
          label={`Row ${props.rowIndex + 1}, column ${i + 1}`}
          alignment={props.alignments[i]}
          dragSource={props.dragSource === true || props.dragSource === column}
          header={props.header}
          active={currentColumn === column}
          rangeSelected={
            !!props.selectedColumns &&
            i >= props.selectedColumns.left &&
            i <= props.selectedColumns.right
          }
          caret={currentColumn === column ? props.caret : undefined}
          editable={props.editable}
          activate={(caret) => props.activate(column, caret)}
          navigate={props.navigate}
          paste={props.paste}
          editorRef={props.editorRef}
          openComment={props.openComment}
          canvas={props.canvas}
        />
      ))}
    </tr>
  );
}

function AxisHandle({
  axis,
  entity,
  label,
  pinned,
  visible,
  dragging,
  children,
}: AxisTarget & {
  label: string;
  pinned: boolean;
  visible: boolean;
  dragging: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = `${axis}:${entity}`;
  const data = { axis, entity };
  const drag = useDraggable({ id, data, disabled: pinned });
  const target = useDroppable({ id, data, disabled: pinned });
  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      asChild
      align="start"
      className={menuClass}
      trigger={
        <button
          type="button"
          title={label}
          aria-label={label}
          data-draggable="table-axis"
          ref={(node) => {
            drag.setNodeRef(node);
            target.setNodeRef(node);
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            drag.listeners?.onPointerDown?.(e);
            // The menu opens on click so a press can start a drag.
            e.preventDefault();
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
          className={`relative flex items-center justify-center touch-none text-secondary hover:text-primary ${axis === "row" ? "h-8 w-5" : "h-5 w-8"} ${pinned ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"} ${dragging && !drag.isDragging ? "invisible pointer-events-none" : visible || open || drag.isDragging ? "pointer-events-auto" : "pointer-events-none opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100"}`}
        >
          <span
            aria-hidden
            className={`pointer-events-none shrink-0 rounded-full border border-border bg-bg-page px-1 py-0.5 ${axis === "row" ? "rotate-90" : ""}`}
          >
            <MoreOptionsTiny />
          </span>
        </button>
      }
    >
      {children}
    </Menu>
  );
}
