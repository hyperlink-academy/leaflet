// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "prosemirror-view";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createUndoManager } from "src/undoManager";
import { createYjsText } from "src/utils/createYjsText";
import { TableCellEditor, type Navigation } from "./TableCellEditor";
import { schema } from "../TextBlock/schema";
import {
  cancelEditorCommentDraft,
  startFocusedBlockCommentDraft,
} from "components/EditorComments/editorCommentDraftActions";
import { useEditorCommentDraftStore } from "components/EditorComments/editorCommentStores";

const persisted = vi.hoisted(() => vi.fn(async (_args: unknown) => {}));
const cellTexts = vi.hoisted(() => new Map<string, string>());
const deleteComment = vi.hoisted(() => vi.fn(async (_args: unknown) => {}));
const undoManager = createUndoManager();
vi.mock("src/replicache", () => {
  const rep = {
    mutate: {
      assertFact: persisted,
      deleteEditorComment: deleteComment,
    },
  };
  return {
    useReplicache: () => ({ rep, undoManager }),
    useEntity: (entity: string) => {
      const value = cellTexts.get(entity);
      return value ? { data: { type: "text", value } } : null;
    },
  };
});

test("deleting the last marked character removes its thread in the same undo step", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const editorRef: { current: EditorView | null } = { current: null };
  let linked = true;
  cellTexts.set("commented-cell", createYjsText("abc"));
  deleteComment.mockImplementation(async () => {
    linked = false;
    undoManager.add({
      undo: () => {
        linked = true;
      },
      redo: () => {
        linked = false;
      },
    });
  });
  try {
    await act(async () =>
      root.render(
        createElement(TableCellEditor, {
          cell: "commented-cell",
          table: "table",
          label: "Row 1, column 1",
          comments: "thread",
          editorRef,
          onNavigate: () => false,
          onPaste: () => {},
        }),
      ),
    );
    const view = editorRef.current!;
    await act(async () => {
      startFocusedBlockCommentDraft(
        { entityType: "block", entityID: "table", parent: "page" },
        "doc",
      );
    });
    expect(useEditorCommentDraftStore.getState().draft).toEqual({
      blockID: "commented-cell",
      pageID: "page",
    });
    await act(async () => cancelEditorCommentDraft());
    await act(async () => {
      view.dispatch(
        view.state.tr.addMark(
          1,
          3,
          schema.marks.comment.create({ commentID: "thread" }),
        ),
      );
    });
    expect(container.querySelector(".comment-anchor")?.textContent).toBe("ab");
    await act(async () => view.dispatch(view.state.tr.delete(1, 2)));
    expect(deleteComment).not.toHaveBeenCalled();
    await act(async () => view.dispatch(view.state.tr.delete(1, 2)));
    expect(linked).toBe(false);
    expect(deleteComment).toHaveBeenCalledWith({
      blockID: "commented-cell",
      commentEntityID: "thread",
    });
    await act(async () => {
      await undoManager.undo();
    });
    expect(linked).toBe(true);
    expect(container.querySelector(".comment-anchor")?.textContent).toBe("b");
    await act(async () => {
      await undoManager.redo();
    });
    expect(linked).toBe(false);
    expect(view.state.doc.textContent).toBe("c");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    deleteComment.mockReset();
  }
});
vi.mock("src/yjsRealtime", () => ({
  useYjsRealtime: () => null,
  YjsRealtimeConnection: class {},
}));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Range.prototype, "getClientRects");
  Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
});

test("cell keyboard bindings navigate without splitting the document and undo text edits", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const editorRef: { current: EditorView | null } = { current: null };
  cellTexts.set("cell-1", createYjsText("before"));
  const visited: Navigation[] = [];
  const onNavigate = (direction: Navigation) => {
    visited.push(direction);
    return true;
  };
  const renderCell = (label: string) =>
    act(async () =>
      root.render(
        createElement(TableCellEditor, {
          cell: "cell-1",
          label,
          caret: { type: "top", left: 150 },
          editorRef,
          onNavigate,
          onPaste: () => {},
        }),
      ),
    );
  try {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(100, 200, 100, 40),
    );
    const position = vi
      .spyOn(EditorView.prototype, "posAtCoords")
      .mockReturnValue({ pos: 4, inside: 0 });
    await renderCell("Row 1, column 1");
    const view = editorRef.current!;
    expect(position).toHaveBeenCalledWith({ left: 150, top: 212 });
    expect(view.state.selection.head).toBe(4);
    expect(view.state.doc.textContent).toBe("before");
    expect(view.dom.getAttribute("aria-label")).toBe("Row 1, column 1");
    await renderCell("Row 2, column 1");
    expect(editorRef.current).toBe(view);
    expect(view.dom.getAttribute("aria-label")).toBe("Row 2, column 1");

    await act(async () => {
      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        const hadBold =
          view.state.storedMarks?.some((mark) => mark.type.name === "strong") ??
          false;
        view.dom.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "b",
            ...modifier,
            bubbles: true,
            cancelable: true,
          }),
        );
        expect(
          view.state.storedMarks?.some((mark) => mark.type.name === "strong"),
        ).toBe(!hadBold);
      }
    });

    await act(async () => {
      for (const [key, shiftKey] of [
        ["Tab", false],
        ["Tab", true],
        ["Enter", false],
        ["Escape", false],
      ] as const)
        view.dom.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            shiftKey,
            bubbles: true,
            cancelable: true,
          }),
        );
    });
    expect(visited).toEqual(["Tab", "Shift-Tab", "Enter", "Escape"]);
    expect(view.state.doc.childCount).toBe(1);
    const edge = vi.spyOn(view, "endOfTextblock").mockReturnValue(false);
    const arrowUp = () =>
      view.dom.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          bubbles: true,
          cancelable: true,
        }),
      );
    await act(async () => {
      arrowUp();
    });
    expect(visited.at(-1)).toBe("Escape");
    edge.mockReturnValue(true);
    await act(async () => {
      arrowUp();
    });
    expect(visited.at(-1)).toBe("ArrowUp");

    await act(async () => {
      view.dispatch(view.state.tr.insertText("!", 7));
    });
    expect(view.state.doc.textContent).toBe("before!");
    await act(async () => {
      await undoManager.undo();
    });
    expect(view.state.doc.textContent).toBe("before");
    await act(async () => {
      await undoManager.redo();
    });
    expect(view.state.doc.textContent).toBe("before!");
    expect(persisted).toHaveBeenCalled();

    await act(async () => {
      view.dispatch(view.state.tr.insertText(" **bold*", 8));
      const end = view.state.doc.firstChild!.content.size + 1;
      expect(
        view.someProp("handleTextInput", (handle) =>
          handle(view, end, end, "*", () => view.state.tr.insertText("*")),
        ),
      ).toBe(true);
    });
    expect(view.state.doc.textContent).toBe("before! bold");
    expect(view.state.doc.firstChild?.lastChild?.marks[0]?.type.name).toBe(
      "strong",
    );

    const pressDelete = (key: string, repeat = false) =>
      view.dom.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          repeat,
          bubbles: true,
          cancelable: true,
        }),
      );
    await act(async () => {
      pressDelete("Backspace");
      expect(visited).not.toContain("Delete");
      view.dispatch(view.state.tr.delete(1, view.state.doc.content.size - 1));
      pressDelete("Backspace", true);
      expect(visited).not.toContain("Delete");
      pressDelete("Backspace");
      pressDelete("Delete");
      expect(visited.slice(-2)).toEqual(["Delete", "Delete"]);
    });
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
