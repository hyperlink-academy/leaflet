// @vitest-environment jsdom
import type { EditorView } from "prosemirror-view";
import { expect, test, vi } from "vitest";
import { revealCaretAfterKeyboard } from "./revealCaretAfterKeyboard";

vi.mock("src/utils/isDevice", () => ({ isIOS: () => true }));

test("reveals the caret after keyboard changes and leaves native selections alone", () => {
  vi.useFakeTimers();
  vi.stubGlobal("innerHeight", 800);
  const viewport = Object.assign(new EventTarget(), {
    height: 800,
    offsetTop: 0,
    scale: 1,
  });
  vi.stubGlobal("visualViewport", viewport);
  const page = document.body.appendChild(document.createElement("div"));
  page.className = "pageScrollWrapper";
  Object.defineProperties(page, {
    clientHeight: { value: 400 },
    scrollHeight: { value: 1800 },
  });
  page.getBoundingClientRect = () => new DOMRect(0, 0, 360, 900);
  const dom = page.appendChild(document.createElement("div"));
  const word = dom.appendChild(document.createTextNode("select this"));
  const coordsAtPos = vi.fn(() => ({
    top: 610 - page.scrollTop,
    bottom: 630 - page.scrollTop,
  }));
  const view = {
    dom,
    hasFocus: () => document.activeElement === dom,
    coordsAtPos,
    state: { selection: { head: 8, empty: true } },
  } as unknown as EditorView;
  dom.tabIndex = 0;
  const pluginView = revealCaretAfterKeyboard.spec.view!(view);
  function flushLayout() {
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
  }

  try {
    dom.focus();
    flushLayout();
    expect(page.scrollTop).toBe(0);
    viewport.height = 400;
    viewport.dispatchEvent(new Event("resize"));
    viewport.offsetTop = 80;
    viewport.dispatchEvent(new Event("scroll"));
    // Safari can update the native range before ProseMirror reads it.
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(word, 0, word, 6);
    flushLayout();
    expect(coordsAtPos).not.toHaveBeenCalled();
    expect(page.scrollTop).toBe(0);
    expect(selection.toString()).toBe("select");

    selection.collapse(word, 6);
    viewport.dispatchEvent(new Event("resize"));
    flushLayout();
    expect(coordsAtPos).toHaveBeenCalledWith(8);
    expect(page.scrollTop).toBe(158);

    viewport.offsetTop = 0;
    viewport.dispatchEvent(new Event("scroll"));
    dom.dispatchEvent(new Event("touchstart"));
    viewport.dispatchEvent(new Event("scroll"));
    flushLayout();
    expect(page.scrollTop).toBe(158);
    dom.dispatchEvent(new Event("touchend"));

    dom.blur();
    viewport.dispatchEvent(new Event("scroll"));
    flushLayout();
    expect(page.scrollTop).toBe(158);
  } finally {
    pluginView.destroy?.();
    page.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
