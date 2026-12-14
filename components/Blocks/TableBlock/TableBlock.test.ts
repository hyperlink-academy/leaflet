// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "prosemirror-view";
import { TextSelection } from "prosemirror-state";
import { useEditorStates } from "src/state/useEditorState";
import { createYjsText } from "src/utils/createYjsText";
import { expect, test, vi } from "vitest";
import { Doc, XmlElement, XmlText, encodeStateAsUpdate } from "yjs";
import { fromByteArray } from "base64-js";
import { LinkPopover, useLinkPopoverStore } from "components/LinkPopover";
import { createUndoManager } from "src/undoManager";
import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
} from "y-protocols/awareness";
import { useUIState } from "src/useUIState";
import { yjsUpdateToPlaintext } from "src/utils/yjsFragmentToString";
import type { FactInput } from "src/replicache/mutations";
import { TableBlock } from "./index";
import { focusTableCell, usePendingTableFocus } from "./pendingFocus";
import { useEditorCommentSheetStore } from "components/EditorComments/editorCommentStores";
import type { Navigation } from "./TableCellEditor";

let awareness: Awareness | undefined;
let useRealCellEditor = false;
const cellTexts = new Map<string, string>();
let tableUndo = createUndoManager();
const { assertFact, editTableAxis, pasteTableGrid, query } = vi.hoisted(() => ({
  assertFact: vi.fn(async (_facts: FactInput | FactInput[]) => {}),
  editTableAxis: vi.fn(async () => {}),
  pasteTableGrid: vi.fn(async () => {}),
  query: vi.fn(),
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
  const rep = { mutate: { assertFact, editTableAxis, pasteTableGrid }, query };
  return {
    useReplicache: () => ({ rep, undoManager: tableUndo }),
    useEntity: (entity: string) => {
      const value = cellTexts.get(entity);
      return value ? { data: { type: "text", value } } : null;
    },
  };
});
vi.mock("../TextBlock/RenderYJSFragment", () => ({
  RenderYJSFragment: () => null,
}));
vi.mock("../TextBlock/RemoteCursors", () => ({
  RemoteCursors: () => null,
}));
vi.mock("../TextBlock/useCollabText", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../TextBlock/useCollabText")>()),
  flushPendingTextWrites: async () => {},
}));
vi.mock("src/yjsRealtime", () => ({
  useYjsRealtime: () => (awareness ? { awareness } : null),
  YjsRealtimeConnection: class {},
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
vi.mock("./TableCellEditor", async (importOriginal) => {
  const { TableCellEditor } =
    await importOriginal<typeof import("./TableCellEditor")>();
  return {
    TableCellEditor: (props: React.ComponentProps<typeof TableCellEditor>) =>
      useRealCellEditor
        ? h(TableCellEditor, props)
        : h("div", {
            tabIndex: 0,
            "aria-label": props.label,
            "data-caret": JSON.stringify(props.caret),
            ref: (node: HTMLElement | null) => {
              node?.focus();
            },
            onKeyDown: (event: KeyboardEvent) => {
              if (props.onNavigate(event.key as Navigation))
                event.preventDefault();
            },
          }),
  };
});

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
    expect(assertFact).toHaveBeenCalledWith({
      entity: "table",
      attribute: "table/header-row",
      data: { type: "boolean", value: false },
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
    query.mockResolvedValueOnce(true);
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(usePendingTableFocus.getState().table).toMatchObject({
      column: "b",
    });
    await act(async () => {
      focusTableCell("table", undefined);
    });
    editTableAxis.mockClear();
    query.mockResolvedValueOnce(false);
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Delete",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(editTableAxis).toHaveBeenCalledWith({
      table: "table",
      permission_set: "set",
      axis: "row",
      change: { type: "delete", entity: "second", onlyIfEmpty: true },
    });
    expect(activeLabel()).toBe("Row 1, column 2");
    editTableAxis.mockClear();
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
    await act(async () => {
      focusTableCell("table", { axis: "row", entity: "second" });
    });
    expect(activeLabel()).toBe("Row 2, column 1");
    await act(async () => {
      focusTableCell("table", { axis: "column", entity: "b" });
    });
    expect(activeLabel()).toBe("Row 1, column 2");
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
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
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
    // dnd-kit defers removing its document click blocker after a drag.
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("opens the shared popover on a cell link, removes just that link, and follows modifier-clicks", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  useRealCellEditor = true;
  const position = vi
    .spyOn(EditorView.prototype, "posAtCoords")
    .mockReturnValue(null);
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  const first = "/docs#first";
  const firstURL = new URL(first, document.baseURI).href;
  const second = "https://second.test";
  const doc = new Doc();
  const paragraph = new XmlElement("paragraph");
  const text = new XmlText();
  text.insert(0, "First", { link: { href: first } });
  text.insert(5, "Second", { link: { href: second } });
  paragraph.insert(0, [text]);
  doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
  cellTexts.set("firsta", fromByteArray(encodeStateAsUpdate(doc)));

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const click = (anchor: Element, extra?: MouseEventInit) =>
    anchor.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, ...extra }),
    );
  try {
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    await act(async () =>
      root.render(
        h(
          "div",
          null,
          h(TableBlock, block),
          h(LinkPopover, { pageID: "page" }),
        ),
      ),
    );
    const content = host.querySelector("th [data-table-cell-content]")!;
    content.innerHTML = `<a href="${first}">First</a><a href="${second}">Second</a>`;
    const inactiveLink = content.querySelector("a")!;
    await act(async () => {
      expect(click(inactiveLink, { metaKey: true })).toBe(false);
    });
    expect(open).toHaveBeenCalledWith(
      firstURL,
      "_blank",
      "noopener,noreferrer",
    );
    expect(host.querySelector("[data-table-cell-id]")).toBeNull();

    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const openSheet = vi
      .spyOn(useEditorCommentSheetStore.getState(), "openSheet")
      .mockImplementation(() => {});
    const commented = document.createElement("span");
    commented.className = "comment-anchor";
    commented.dataset.commentId = "thread";
    inactiveLink.replaceWith(commented);
    commented.appendChild(inactiveLink);
    await act(async () => {
      click(inactiveLink);
    });
    expect(openSheet).toHaveBeenCalledWith("page", "thread");
    expect(useLinkPopoverStore.getState().anchorElement).toBeNull();
    openSheet.mockRestore();
    commented.replaceWith(inactiveLink);

    await act(async () => {
      inactiveLink.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
      );
      expect(inactiveLink.isConnected).toBe(true);
      click(inactiveLink);
    });
    const editor = host.querySelector('[data-table-cell-id="firsta"]')!;
    const popover = document.querySelector(".link-popover")!;
    expect(useLinkPopoverStore.getState().anchorElement).toBe(
      editor.querySelector("a"),
    );
    expect(popover.querySelector("input")?.value).toBe(first);
    await act(async () => {
      popover.querySelector("input")!.focus();
    });
    expect(editor.isConnected).toBe(true);
    await act(async () => {
      popover
        .querySelector('[title="Open link"]')!
        .dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
        );
      popover
        .querySelector('[title="Remove link"]')!
        .dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
        );
    });
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith(
      firstURL,
      "_blank",
      "noopener,noreferrer",
    );
    expect(editor.textContent).toBe("FirstSecond");
    expect(
      Array.from(editor.querySelectorAll("a"), (a) => a.getAttribute("href")),
    ).toEqual([second]);

    await act(async () => tableUndo.undo());
    expect(editor.querySelectorAll("a")).toHaveLength(2);
    await act(async () => {
      click(editor.querySelectorAll("a")[1], { ctrlKey: true });
    });
    expect(open).toHaveBeenLastCalledWith(
      new URL(second).href,
      "_blank",
      "noopener,noreferrer",
    );
    expect(useLinkPopoverStore.getState().anchorElement).toBeNull();
  } finally {
    await act(async () => root.unmount());
    useLinkPopoverStore.getState().close();
    useRealCellEditor = false;
    position.mockRestore();
    open.mockRestore();
    cellTexts.clear();
    tableUndo = createUndoManager();
    doc.destroy();
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("pastes a partial Google Sheets range starting at the selected cell", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useRealCellEditor = true;
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  });
  const position = vi
    .spyOn(EditorView.prototype, "posAtCoords")
    .mockReturnValue(null);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const rows = ["first", "second"];
  const columns = ["a", "b"];
  const facts: FactInput[] = [];
  for (const [attribute, ids] of [
    ["table/row", rows],
    ["table/column", columns],
  ] as const) {
    ids.forEach((value, index) =>
      facts.push({
        id: `${attribute}-${index}`,
        entity: "table",
        attribute,
        data: { type: "ordered-reference", value, position: `a${index}` },
      }),
    );
  }
  for (const row of rows) {
    for (const column of columns) {
      const cell = row + column;
      facts.push(
        {
          id: row + column + "-ref",
          entity: row,
          attribute: "table/row/cell",
          data: { type: "reference", value: cell },
        },
        {
          entity: cell,
          attribute: "table/cell/column",
          data: { type: "reference", value: column },
        },
      );
    }
  }
  query.mockImplementation((read) =>
    read({
      scan: ({ prefix }: { prefix: string }) => ({
        toArray: async () =>
          facts.filter((fact) =>
            `${fact.entity}-${fact.attribute}`.startsWith(prefix),
          ),
      }),
    }),
  );

  try {
    assertFact.mockClear();
    await act(async () => root.render(h(TableBlock, block)));
    await act(async () => {
      host
        .querySelector("th:nth-child(2)")!
        .dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
        );
    });
    const editor = host.querySelector<HTMLElement>(
      '[data-table-cell-id="firstb"]',
    )!;
    expect(document.activeElement).toBe(editor);
    const clipboard = new Map([
      [
        "text/html",
        `<google-sheets-html-origin>
        <style type="text/css">td { white-space: nowrap; }</style>
        <table><tbody>
          <tr><td data-sheets-value='{"1":2,"2":"Apple"}'>Apple</td></tr>
          <tr><td data-sheets-value='{"1":2,"2":"Pear"}'>Pear</td></tr>
        </tbody></table>
      </google-sheets-html-origin>`,
      ],
      ["text/plain", "Apple\nPear"],
    ]);
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", {
      value: { getData: (type: string) => clipboard.get(type) ?? "" },
    });

    await act(async () => {
      editor.dispatchEvent(paste);
    });

    expect(pasteTableGrid).toHaveBeenCalledWith(
      expect.objectContaining({
        table: "table",
        row: "first",
        column: "b",
        height: 2,
        width: 1,
      }),
    );
    const [updates] = assertFact.mock.lastCall!;
    expect(
      Array.isArray(updates) &&
        updates.map((fact) =>
          fact.attribute === "block/text"
            ? [fact.entity, yjsUpdateToPlaintext(fact.data.value)]
            : null,
        ),
    ).toEqual([
      ["firstb", "Apple"],
      ["secondb", "Pear"],
    ]);
  } finally {
    await act(async () => root.unmount());
    useRealCellEditor = false;
    position.mockRestore();
    Reflect.deleteProperty(Range.prototype, "getClientRects");
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
    query.mockReset();
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("selects a rectangle by mouse or keyboard without sending cell commands to block selection", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  const globalKey = vi.fn();
  window.addEventListener("keydown", globalKey);
  const pointer = (
    target: Element,
    type: string,
    options: MouseEventInit = {},
  ) =>
    target.dispatchEvent(
      Object.assign(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          buttons: 1,
          ...options,
        }),
        { pointerType: "mouse", isPrimary: true, pointerId: 1 },
      ),
    );
  const key = (key: string, options: KeyboardEventInit = {}) =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...options,
      }),
    );
  const count = () =>
    node.querySelectorAll("[data-table-cell-selected]").length;
  try {
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    await act(async () => root.render(h(TableBlock, block)));
    const [a, b, c, d] = node.querySelectorAll("th, td");
    await act(async () => {
      pointer(a, "pointerdown");
      pointer(a, "pointermove");
    });
    expect(count()).toBe(0);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Row 1, column 1",
    );

    await act(async () => {
      pointer(d, "pointermove");
      pointer(d, "pointerup");
      d.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
      );
    });
    expect(count()).toBe(4);
    expect(document.activeElement?.hasAttribute("data-table-block")).toBe(true);
    await act(async () => {
      key("ArrowLeft", { shiftKey: true });
    });
    expect([...node.querySelectorAll("[data-table-cell-selected]")]).toEqual([
      a,
      c,
    ]);
    await act(async () => {
      key("Escape");
      key("F2");
    });
    expect(count()).toBe(0);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Row 2, column 1",
    );

    await act(async () => {
      pointer(b, "pointerdown", { shiftKey: true });
      pointer(b, "pointerup");
    });
    expect(count()).toBe(4);

    query.mockResolvedValueOnce({ cells: [] });
    editTableAxis.mockClear();
    globalKey.mockClear();
    await act(async () => {
      expect(key("Delete")).toBe(false);
    });
    expect(globalKey).not.toHaveBeenCalled();
    expect(editTableAxis).not.toHaveBeenCalled();

    await act(async () => {
      pointer(d, "pointerdown");
      pointer(d, "pointerup");
    });
    expect(count()).toBe(0);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Row 2, column 2",
    );
  } finally {
    window.removeEventListener("keydown", globalKey);
    await act(async () => root.unmount());
    useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
    node.remove();
    vi.unstubAllGlobals();
  }
});

test.each([
  { key: "ArrowRight", row: "first", column: "a", edge: 5, selected: [0, 1] },
  { key: "ArrowLeft", row: "first", column: "b", edge: 1, selected: [0, 1] },
  { key: "ArrowUp", row: "second", column: "a", edge: 1, selected: [0, 2] },
  { key: "ArrowDown", row: "first", column: "a", edge: 5, selected: [0, 2] },
])(
  "Shift+$key extends text selection until it reaches a cell edge",
  async ({ key, row, column, edge, selected }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    useRealCellEditor = true;
    const cell = row + column;
    cellTexts.set(cell, createYjsText("text"));
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const press = (view: EditorView) =>
      view.someProp("handleKeyDown", (handleKeyDown) =>
        handleKeyDown(
          view,
          new KeyboardEvent("keydown", {
            key,
            shiftKey: true,
          }),
        ),
      );
    const selectedCells = () => [
      ...host.querySelectorAll("[data-table-cell-selected]"),
    ];
    try {
      useUIState.getState().focusAndSelectBlock(block);
      focusTableCell("table", { row, column });
      await act(async () => root.render(h(TableBlock, block)));
      const view = useEditorStates.getState().editorStates[cell]?.view;
      expect(view?.dom).toBe(document.activeElement);
      await act(async () => {
        view!.dispatch(
          view!.state.tr.setSelection(
            TextSelection.create(view!.state.doc, 2, 3),
          ),
        );
        expect(press(view!)).toBeFalsy();
      });
      expect(selectedCells()).toEqual([]);

      await act(async () => {
        view!.dispatch(
          view!.state.tr.setSelection(
            TextSelection.create(view!.state.doc, 2, edge),
          ),
        );
        expect(press(view!)).toBe(true);
      });
      const cells = host.querySelectorAll("th, td");
      expect(selectedCells()).toEqual(selected.map((index) => cells[index]));
      expect(document.activeElement).toBe(
        host.querySelector("[data-table-block]"),
      );
    } finally {
      await act(async () => root.unmount());
      focusTableCell("table", undefined);
      useRealCellEditor = false;
      cellTexts.delete(cell);
      useUIState.setState({ focusedEntity: null, selectedBlocks: [] });
      host.remove();
      vi.unstubAllGlobals();
    }
  },
);
