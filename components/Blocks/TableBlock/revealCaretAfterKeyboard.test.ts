// @vitest-environment jsdom
import type { EditorView } from "prosemirror-view";
import { expect, test, vi } from "vitest";
import { revealCaretAfterKeyboard } from "./revealCaretAfterKeyboard";

vi.mock("src/utils/isDevice", () => ({ isIOS: () => true }));

test("reveals a cell caret after the keyboard resizes and pans the viewport", () => {
  vi.useFakeTimers();
  vi.stubGlobal("innerHeight", 800);
  const viewport = Object.assign(new EventTarget(), {
    height: 800,
    offsetTop: 0,
    scale: 1,
  });
  vi.stubGlobal("visualViewport", viewport);
  const page = document.createElement("div");
  page.className = "pageScrollWrapper";
  Object.defineProperties(page, {
    clientHeight: { value: 400 },
    scrollHeight: { value: 1800 },
  });
  page.getBoundingClientRect = () => new DOMRect(0, 0, 360, 900);
  const dom = page.appendChild(document.createElement("div"));
  const hasFocus = vi.fn(() => true);
  const coordsAtPos = vi.fn(() => ({
    top: 610 - page.scrollTop,
    bottom: 630 - page.scrollTop,
  }));
  const view = {
    dom,
    hasFocus,
    coordsAtPos,
    state: { selection: { head: 8 } },
  } as unknown as EditorView;
  const stop = revealCaretAfterKeyboard(view);
  const flushLayout = () => {
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
  };

  try {
    flushLayout();
    expect(page.scrollTop).toBe(0);
    viewport.height = 400;
    viewport.dispatchEvent(new Event("resize"));
    viewport.offsetTop = 80;
    viewport.dispatchEvent(new Event("scroll"));
    flushLayout();
    expect(coordsAtPos).toHaveBeenCalledWith(8);
    expect(page.scrollTop).toBe(158);

    hasFocus.mockReturnValue(false);
    viewport.offsetTop = 0;
    viewport.dispatchEvent(new Event("scroll"));
    flushLayout();
    expect(page.scrollTop).toBe(158);
  } finally {
    stop?.();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
