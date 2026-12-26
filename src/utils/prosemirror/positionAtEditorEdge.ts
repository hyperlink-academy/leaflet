import type { EditorView } from "prosemirror-view";

export function positionAtEditorEdge(
  view: EditorView,
  { type, left }: { type: "top" | "bottom"; left: number },
) {
  const rect = view.dom.getBoundingClientRect();
  const inset = Math.min(12, rect.height / 2);
  return view.posAtCoords({
    top: type === "top" ? rect.top + inset : rect.bottom - inset,
    left: Math.max(rect.left, Math.min(left, rect.right - 1)),
  });
}
