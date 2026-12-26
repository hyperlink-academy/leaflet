// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { LONG_PRESS_DELAY, useLongPress } from "./useLongPress";

test("editor presses and cancelled gestures never transfer focus to the block", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const focusBlock = vi.fn(() => host.querySelector("section")!.focus());
  function Block() {
    const { longPressHandlers } = useLongPress(focusBlock);
    return h("section", { tabIndex: -1, ...longPressHandlers }, [
      h("div", { key: "other", id: "other" }),
      h("div", { key: "table", "data-table-block": "" }, [
        h("div", { key: "cell", tabIndex: 0, contentEditable: true }),
        h("div", { key: "inactive", id: "inactive-cell" }),
      ]),
    ]);
  }

  const pointer = (target: Element, type: string) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));

  try {
    await act(async () => root.render(h(Block)));
    const editor = host.querySelector<HTMLElement>("[contenteditable]")!;
    editor.focus();
    for (const node of [editor, host.querySelector("#inactive-cell")!]) {
      await act(async () => {
        pointer(node, "pointerdown");
        vi.advanceTimersByTime(LONG_PRESS_DELAY);
        pointer(node, "pointerup");
      });
      expect(document.activeElement).toBe(editor);
      expect(focusBlock).not.toHaveBeenCalled();
    }

    const other = host.querySelector("#other")!;
    await act(async () => {
      pointer(other, "pointerdown");
      pointer(other, "pointercancel");
      vi.advanceTimersByTime(LONG_PRESS_DELAY);
    });
    expect(focusBlock).not.toHaveBeenCalled();
    await act(async () => {
      pointer(other, "pointerdown");
      vi.advanceTimersByTime(LONG_PRESS_DELAY);
    });
    expect(focusBlock).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
