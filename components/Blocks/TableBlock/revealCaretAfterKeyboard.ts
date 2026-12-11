import type { EditorView } from "prosemirror-view";
import { isIOS } from "src/utils/isDevice";

export function revealCaretAfterKeyboard(view: EditorView) {
  const viewport = window.visualViewport;
  const page = view.dom.closest<HTMLElement>(".pageScrollWrapper");
  if (!isIOS() || !viewport || !page) return;

  let frame = 0;
  const reveal = () => {
    if (
      view.isDestroyed ||
      !view.hasFocus() ||
      viewport.scale !== 1 ||
      viewport.height >= window.innerHeight ||
      page.clientHeight >= page.scrollHeight
    )
      return;

    const bounds = page.getBoundingClientRect();
    const caret = view.coordsAtPos(view.state.selection.head);
    const top = Math.max(bounds.top, viewport.offsetTop) + 8;
    const bottom =
      Math.min(bounds.bottom, viewport.offsetTop + viewport.height) - 8;
    if (bottom <= top) return;
    if (caret.bottom > bottom) page.scrollTop += caret.bottom - bottom;
    else if (caret.top < top) page.scrollTop -= top - caret.top;
  };
  function schedule() {
    cancelAnimationFrame(frame);
    // Allow the resized viewport and the document layout to settle before measuring.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(reveal);
    });
  }

  viewport.addEventListener("resize", schedule);
  viewport.addEventListener("scroll", schedule);
  schedule();
  return () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener("resize", schedule);
    viewport.removeEventListener("scroll", schedule);
  };
}
