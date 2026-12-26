import { Plugin } from "prosemirror-state";
import { isIOS } from "src/utils/isDevice";
import { hasNativeTextSelection } from "./hasNativeTextSelection";

export const revealCaretAfterKeyboard = new Plugin({
  view(view) {
    const viewport = window.visualViewport;
    const page = view.dom.closest<HTMLElement>(".pageScrollWrapper");
    if (!isIOS() || !viewport || !page) return {};
    const layout = page.closest(".viewportSizeLayout");

    let frame = 0;
    let touching = false;
    const cancel = () => cancelAnimationFrame(frame);
    const reveal = () => {
      if (
        view.isDestroyed ||
        !view.hasFocus() ||
        touching ||
        view.composing ||
        !view.state.selection.empty ||
        hasNativeTextSelection(view.dom) ||
        viewport.scale !== 1 ||
        viewport.height >= window.innerHeight ||
        page.clientHeight >= page.scrollHeight
      )
        return;

      const bounds = page.getBoundingClientRect();
      const caret = view.coordsAtPos(view.state.selection.head);
      const viewportTop = layout
        ? layout.getBoundingClientRect().top + viewport.pageTop
        : viewport.offsetTop;
      const top = Math.max(bounds.top, viewportTop) + 8;
      const bottom = Math.min(bounds.bottom, viewportTop + viewport.height) - 8;
      if (bottom <= top) return;
      if (caret.bottom > bottom) page.scrollTop += caret.bottom - bottom;
      else if (caret.top < top) page.scrollTop -= top - caret.top;
    };

    const schedule = () => {
      cancel();
      // The shared viewport layout commits before measuring the caret.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(reveal);
      });
    };
    const focus = () => {
      viewport.addEventListener("resize", schedule);
      viewport.addEventListener("scroll", schedule);
      schedule();
    };
    const blur = () => {
      cancel();
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
    };

    view.dom.addEventListener("focus", focus);
    view.dom.addEventListener("blur", blur);
    const touchStart = () => {
      touching = true;
      cancel();
    };
    const touchEnd = () => {
      touching = false;
    };
    view.dom.addEventListener("touchstart", touchStart, { passive: true });
    view.dom.addEventListener("touchend", touchEnd);
    view.dom.addEventListener("touchcancel", touchEnd);
    if (view.hasFocus()) focus();
    return {
      destroy() {
        blur();
        view.dom.removeEventListener("focus", focus);
        view.dom.removeEventListener("blur", blur);
        view.dom.removeEventListener("touchstart", touchStart);
        view.dom.removeEventListener("touchend", touchEnd);
        view.dom.removeEventListener("touchcancel", touchEnd);
      },
    };
  },
});
