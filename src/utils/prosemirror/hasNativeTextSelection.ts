export function hasNativeTextSelection(editor: HTMLElement) {
  const selection = editor.ownerDocument.getSelection();
  return (
    !!selection &&
    !selection.isCollapsed &&
    editor.contains(selection.anchorNode) &&
    editor.contains(selection.focusNode)
  );
}
