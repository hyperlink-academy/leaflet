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
const { setTableHeaderRow, assertFact } = vi.hoisted(() => ({
  setTableHeaderRow: vi.fn(async () => {}),
  assertFact: vi.fn(async () => {}),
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
  const rep = { mutate: { setTableHeaderRow, assertFact } };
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
