// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { Doc } from "yjs";
import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import { useUIState } from "src/useUIState";
import { TableBlock } from "./index";

let awareness: Awareness | undefined;
const { setTableHeaderRow, assertFact, editTableAxis } = vi.hoisted(() => ({
  setTableHeaderRow: vi.fn(async () => {}),
  assertFact: vi.fn(async () => {}),
  editTableAxis: vi.fn(async () => {}),
}));
const block = {
  pageType: "doc",
  entityID: "table",
  factID: "fact",
  parent: "page",
  position: "a0",
  nextPosition: null,
  type: "table",
  previousBlock: null,
  nextBlock: null,
} as const;

vi.mock("../Block", () => ({
  BlockLayout: ({
    children,
    extraOptions,
    isSelected,
  }: {
    children: ReactNode;
    extraOptions?: ReactNode;
    isSelected: boolean;
  }) => h("div", null, children, isSelected ? extraOptions : null),
}));
vi.mock("../SettingsTriggerButton", () => ({
  BlockSettings: ({
    label,
    children,
  }: {
    label: string;
    children: ReactNode;
  }) => h("div", { "aria-label": `${label} Settings` }, children),
}));
vi.mock("components/EntitySetProvider", () => ({
  useEntitySetContext: () => ({ permissions: { write: true }, set: "set" }),
}));
vi.mock("components/Menu", () => ({
  Menu: ({ trigger }: { trigger: ReactNode }) => trigger,
  MenuItem: () => null,
  MenuSeparator: () => null,
  RadioMenuGroup: () => null,
  RadioMenuItem: () => null,
}));
vi.mock("src/replicache", () => {
  const rep = { mutate: { setTableHeaderRow, assertFact, editTableAxis } };
  return {
    useReplicache: () => ({
      rep,
      undoManager: { withUndoGroup: (run: () => unknown) => run() },
    }),
  };
});
vi.mock("../TextBlock/RenderYJSFragment", () => ({
  RenderYJSFragment: () => null,
}));
vi.mock("../TextBlock/useCollabText", () => ({
  flushPendingTextWrites: async () => {},
}));
vi.mock("src/yjsRealtime", () => ({
  useYjsRealtime: () => (awareness ? { awareness } : null),
}));
vi.mock("./useTableSnapshot", () => {
  const cols = ["a", "b"];
  const rows = ["first", "second"];
  const cells = Object.fromEntries(
    rows.map((row) => [
      row,
      Object.fromEntries(
        cols.map((col) => [
          col,
          {
            id: row + col,
            text: null,
            generation: row === "second" && col === "b" ? "pasted" : "",
          },
        ]),
      ),
    ]),
  );
  const snapshot = {
    rows,
    columns: cols,
    cells,
    alignments: ["left", "right"],
    header: true,
    striped: false,
    borders: true,
    loaded: true,
  };
  return { useTableSnapshot: () => snapshot };
});
vi.mock("./TableCellEditor", () => ({
  TableCellEditor: ({
    label,
    onNavigate,
    caret,
  }: {
    label: string;
    onNavigate: (key: string) => boolean;
    caret?: { type: string; left: number; top: number };
  }) =>
    h("div", {
      tabIndex: 0,
      "aria-label": label,
      "data-caret": JSON.stringify(caret),
      ref: (node: HTMLElement | null) => {
        node?.focus();
      },
      onKeyDown: (event: KeyboardEvent) => {
        if (onNavigate(event.key)) event.preventDefault();
      },
    }),
}));

test("the first pointer press edits its cell and Enter stays in the same column", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  const activeLabel = () => document.activeElement?.getAttribute("aria-label");
  try {
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    await act(async () => root.render(h(TableBlock, block)));
    expect(node.querySelector('[aria-label="Table Settings"]')).toBeNull();
    const scrollport = node.querySelector<HTMLElement>(
      "[data-table-scrollport]",
    )!;
    Object.defineProperties(scrollport, {
      clientWidth: { value: 250 },
      scrollWidth: { value: 500 },
    });
    const scrollTo = (offset: number) =>
      act(async () => {
        scrollport.scrollLeft = offset;
        scrollport.dispatchEvent(new Event("scroll"));
      });
    const edges = () =>
      Array.from(
        node.querySelectorAll<HTMLElement>("[data-scroll-edge]"),
        (edge) => edge.dataset.scrollEdge,
      );
    await scrollTo(0);
    expect(edges()).toEqual(["right"]);
    expect(scrollport.className).not.toContain("clip-path");
    await scrollTo(4);
    expect(edges()).toEqual(["left", "right"]);
    expect(scrollport.className).not.toContain("clip-path");
    expect(
      node.querySelector('[data-scroll-edge="left"]')?.classList,
    ).toContain("left-0");
    await scrollTo(125);
    expect(edges()).toEqual(["left", "right"]);
    await scrollTo(250);
    expect(edges()).toEqual(["left"]);
    await scrollTo(0);
    const table = node.querySelector("table")!;
    const [firstRowFirstCell, firstRowSecondCell] = node.querySelectorAll("th");
    Object.defineProperty(table, "offsetWidth", { value: 250 });
    Object.defineProperty(firstRowFirstCell, "offsetWidth", { value: 100 });
    Object.defineProperty(firstRowSecondCell, "offsetWidth", { value: 150 });
    await act(async () => {
      firstRowSecondCell.dispatchEvent(
        new MouseEvent("pointerdown", {
          button: 0,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(activeLabel()).toBe("Row 1, column 2");
    const rowGrip = node.querySelector('[aria-label="Row 1 options"]');
    expect(rowGrip?.closest("[data-table-row-grips]")).toBeTruthy();
    expect(scrollport.contains(rowGrip)).toBe(false);
    expect(
      Array.from(table.querySelectorAll("col"), (col) => col.style.width),
    ).toEqual(["100px", "150px"]);
    expect(node.querySelector('[aria-label="Table Settings"]')).not.toBeNull();
    const settings = node.querySelector('[aria-label="Table Settings"]')!;
    const toggles = Array.from(settings.querySelectorAll("button"));
    expect(toggles.map((button) => button.textContent)).toEqual([
      "Header row",
      "Borders",
      "Striped rows",
    ]);
    await act(async () => {
      toggles.forEach((button) => button.click());
    });
    expect(setTableHeaderRow).toHaveBeenCalledWith({
      table: "table",
      enabled: false,
    });
    expect(assertFact).toHaveBeenCalledWith({
      entity: "table",
      attribute: "table/borders",
      data: { type: "boolean", value: false },
    });
    expect(assertFact).toHaveBeenCalledWith({
      entity: "table",
      attribute: "table/style",
      data: { type: "table-style-union", value: "striped" },
    });
    const blockMouseDown = vi.fn();
    document.body.addEventListener("mousedown", blockMouseDown);
    const editor = document.activeElement!;
    editor.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(blockMouseDown).not.toHaveBeenCalled();
    editor.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, shiftKey: true }),
    );
    expect(blockMouseDown).toHaveBeenCalledTimes(1);
    document.body.removeEventListener("mousedown", blockMouseDown);
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(activeLabel()).toBe("Row 2, column 2");
    expect(table.querySelectorAll("col")).toHaveLength(2);
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(table.querySelectorAll("col")).toHaveLength(0);

    // Keep native touch scrolling on pointerdown, then handle the tap without
    // allowing the compatibility mousedown to focus the table frame first.
    await act(async () => {
      const press = Object.assign(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        { pointerType: "touch" },
      );
      expect(firstRowFirstCell.dispatchEvent(press)).toBe(true);
      expect(activeLabel()).toBeNull();
      const mouseDown = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
      });
      expect(firstRowFirstCell.dispatchEvent(mouseDown)).toBe(false);
      firstRowFirstCell.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          clientX: 25,
          clientY: 45,
        }),
      );
    });
    expect(activeLabel()).toBe("Row 1, column 1");
    expect(
      JSON.parse(document.activeElement!.getAttribute("data-caret")!),
    ).toEqual({
      type: "point",
      left: 25,
      top: 45,
    });
  } finally {
    await act(async () => root.unmount());
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    node.remove();
    vi.unstubAllGlobals();
  }
});

test("outlines a peer's inactive cell until the peer moves or leaves", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const local = new Awareness(new Doc());
  const peer = new Awareness(new Doc());
  awareness = local;
  const receive = () =>
    applyAwarenessUpdate(
      local,
      encodeAwarenessUpdate(peer, [peer.clientID]),
      "peer",
    );
  try {
    local.setLocalStateField("cursor", { entityID: "firsta" });
    await act(async () => root.render(h(TableBlock, block)));
    const [first, second] = node.querySelectorAll("th");
    const pasted = node.querySelectorAll("td")[1];
    expect(first.style.boxShadow).toBe("");
    await act(async () => {
      peer.setLocalState({ cursor: { entityID: "firstb" }, user: { hue: 45 } });
      receive();
    });
    expect(second.style.boxShadow).toContain("inset");
    await act(async () => {
      peer.setLocalStateField("cursor", { entityID: "secondb" });
      receive();
    });
    expect(second.style.boxShadow).toBe("");
    expect(pasted.style.boxShadow).toBe("");
    await act(async () => {
      peer.setLocalStateField("cursor", { entityID: "secondb:pasted" });
      receive();
    });
    expect(pasted.style.boxShadow).toContain("inset");
    await act(async () => {
      peer.setLocalState(null);
      receive();
    });
    expect(pasted.style.boxShadow).toBe("");
  } finally {
    await act(async () => root.unmount());
    awareness = undefined;
    local.doc.destroy();
    peer.doc.destroy();
    vi.unstubAllGlobals();
  }
});

test("previews the dragged cells before a destination and clears the preview on cancel or drop", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const preview = () => document.querySelector("[data-table-drag-preview]");
  const dimmed = () => host.querySelectorAll("[data-table-drag-source]");
  const pointer = (target: EventTarget, type: string, x: number, y: number) =>
    target.dispatchEvent(
      Object.assign(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
        { isPrimary: true, pointerType: "touch" },
      ),
    );

  try {
    useUIState.getState().focusAndSelectBlock(block);
    await act(async () => root.render(h(TableBlock, block)));
    const table = host.querySelector("table")!;
    const scrollport = host.querySelector("[data-table-scrollport]")!;
    Object.defineProperty(table, "offsetWidth", { value: 260 });
    table.getBoundingClientRect = () => new DOMRect(-60, 50, 260, 100);
    scrollport.getBoundingClientRect = () => new DOMRect(40, 36, 160, 114);
    for (const [rowIndex, row] of Array.from(table.rows).entries()) {
      for (const [column, cell] of Array.from(row.cells).entries()) {
        cell.getBoundingClientRect = () =>
          new DOMRect(
            column === 0 ? -60 : 100,
            50 + rowIndex * 50,
            column === 0 ? 160 : 100,
            50,
          );
        cell.querySelector("[data-table-cell-content]")!.textContent =
          `Cell ${rowIndex + 1}:${column + 1}`;
      }
    }

    const rowGrip = host.querySelector('[aria-label="Row 2 options"]')!;
    rowGrip.getBoundingClientRect = () => new DOMRect(30, 109, 20, 32);
    await act(async () => pointer(rowGrip, "pointerdown", 40, 125));
    expect(preview()).toBeNull();
    await act(async () => pointer(document, "pointermove", 40, 135));
    expect(preview()?.textContent).toBe("Cell 2:1Cell 2:2");
    expect((preview()?.firstElementChild as HTMLElement).style.width).toBe(
      "160px",
    );
    expect(preview()?.closest("[inert]")).toBeTruthy();
    expect(scrollport.contains(preview())).toBe(false);
    expect(dimmed()).toHaveLength(2);
    expect(host.querySelector("[data-drop-edge]")).toBeNull();

    await act(async () => pointer(document, "pointercancel", 40, 135));
    expect(preview()).toBeNull();
    expect(dimmed()).toHaveLength(0);
    expect(editTableAxis).not.toHaveBeenCalled();

    const firstColumn = host.querySelector('[aria-label="Column 1 options"]')!;
    const secondColumn = host.querySelector('[aria-label="Column 2 options"]')!;
    firstColumn.getBoundingClientRect = () => new DOMRect(40, 40, 32, 20);
    secondColumn.getBoundingClientRect = () => new DOMRect(134, 40, 32, 20);
    await act(async () => pointer(secondColumn, "pointerdown", 150, 50));
    await act(async () => pointer(document, "pointermove", 139, 50));
    expect(preview()?.textContent).toBe("Cell 1:2Cell 2:2");
    expect(dimmed()).toHaveLength(2);

    await act(async () => pointer(document, "pointermove", 56, 50));
    expect(host.querySelectorAll('[data-drop-edge="left"]')).toHaveLength(2);
    await act(async () => pointer(document, "pointerup", 56, 50));
    expect(editTableAxis).toHaveBeenCalledWith({
      table: "table",
      permission_set: "set",
      axis: "column",
      change: { type: "move", entity: "b", target: "a" },
    });
    expect(preview()).toBeNull();
    expect(dimmed()).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    host.remove();
    vi.unstubAllGlobals();
  }
});
