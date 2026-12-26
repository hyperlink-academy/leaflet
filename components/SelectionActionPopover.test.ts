// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { SelectionActionPopover } from "./SelectionActionPopover";

test("reanchors a live word selection when the keyboard pans or resizes the viewport", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const editor = document.body.appendChild(document.createElement("pre"));
  editor.dataset.entityid = "paragraph";
  const word = editor.appendChild(document.createTextNode("some words"));
  const root = createRoot(host);
  const viewport = Object.assign(new EventTarget(), {
    width: 390,
    height: 800,
    offsetLeft: 0,
    offsetTop: 0,
  });
  vi.stubGlobal("visualViewport", viewport);
  let focusRect = new DOMRect(20, 310, 50, 20);
  const selection = document.getSelection()!;
  const range = document.createRange();
  range.setStart(word, 0);
  range.setEnd(word, 4);
  range.getClientRects = () => [focusRect] as unknown as DOMRectList;
  try {
    await act(async () =>
      root.render(
        h(SelectionActionPopover<string>, {
          containerSelector: "pre[data-entityid]",
          id: "comment-action",
          resolve: () => "Comment",
          children: (label) => label,
        }),
      ),
    );
    await act(async () => {
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });
    const popover = host.querySelector<HTMLElement>("#comment-action")!;
    expect(popover.style.top).toBe("338px");

    // The editor and fixed overlay can have different client origins after pan.
    popover.parentElement!.getBoundingClientRect = () =>
      new DOMRect(0, -100, 0, 0);
    focusRect = new DOMRect(28, 275, 62, 20);
    viewport.offsetTop = 100;
    viewport.height = 450;
    await act(async () => {
      viewport.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("scroll"));
      vi.advanceTimersToNextFrame();
    });
    expect(popover.style.top).toBe("403px");
    expect(popover.style.left).toBe("90px");
    expect(selection.toString()).toBe("some");

    focusRect = new DOMRect(70, 435, 60, 20);
    await act(async () => {
      editor.dispatchEvent(new Event("scroll"));
      vi.advanceTimersToNextFrame();
    });
    expect(popover.style.top).toBe("527px");
    expect(popover.style.left).toBe("130px");

    await act(async () => {
      selection.collapse(word, 4);
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(host.querySelector("#comment-action")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    selection.removeAllRanges();
    editor.remove();
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
