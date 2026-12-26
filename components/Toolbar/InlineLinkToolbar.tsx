import { schema } from "components/Blocks/TextBlock/schema";
import { EditorState, TextSelection } from "prosemirror-state";
import { useUIState } from "src/useUIState";
import { ToolbarButton } from ".";
import { useEffect, useState } from "react";
import { Separator } from "components/Layout";
import { useEditorStates } from "src/state/useEditorState";
import { rangeHasMark } from "src/utils/prosemirror/rangeHasMark";
import { findMarkRange } from "src/utils/prosemirror/findMarkRange";
import { ensureProtocol } from "src/utils/ensureProtocol";
import { Input } from "components/Input";
import { useReplicache } from "src/replicache";
import { CheckTiny } from "components/Icons/CheckTiny";
import { LinkSmall } from "components/Icons/LinkSmall";

const linkSelectionState = (
  editor: EditorState | undefined,
  allowInsert = false,
): { isLink: boolean; disabled: boolean } => {
  if (!editor) return { isLink: false, disabled: true };
  let isLink = false;
  let { to, from, $cursor } = editor.selection as TextSelection;
  if ($cursor) isLink = !!schema.marks.link.isInSet($cursor.marks());
  if (to !== from) isLink = !!rangeHasMark(editor, schema.marks.link, from, to);
  return {
    isLink,
    disabled: editor.selection.empty && !isLink && !allowInsert,
  };
};

export function LinkButton(props: { setToolbarState: (s: "link") => void }) {
  let focusedBlockID = useUIState((s) => s.focusedEntity?.entityID);
  const selectionFor = (s: ReturnType<typeof useEditorStates.getState>) => {
    const entry = focusedBlockID ? s.editorStates[focusedBlockID] : undefined;
    return linkSelectionState(
      entry?.editor,
      entry?.view?.dom.hasAttribute("data-table-cell-id"),
    );
  };
  let isLink = useEditorStates((s) => selectionFor(s).isLink);
  let disabled = useEditorStates((s) => selectionFor(s).disabled);

  return (
    <ToolbarButton
      active={isLink}
      onClick={(e) => {
        e.preventDefault();
        props.setToolbarState("link");
      }}
      disabled={disabled}
      tooltipContent={
        <div className="text-accent-contrast underline">Inline Link</div>
      }
    >
      <LinkSmall />
    </ToolbarButton>
  );
}

export function InlineLinkToolbar(props: { onClose: () => void }) {
  const focusedID = useUIState((s) => s.focusedEntity?.entityID);
  const focusedEditor = useEditorStates((s) =>
    focusedID ? s.editorStates[focusedID] : undefined,
  );
  const allowInsert =
    focusedEditor?.view?.dom.hasAttribute("data-table-cell-id");
  let { undoManager } = useReplicache();
  useEffect(() => {
    if (
      focusedEditor &&
      linkSelectionState(focusedEditor.editor, allowInsert).disabled
    )
      props.onClose();
  }, [focusedEditor, allowInsert, props]);
  const cursor = (focusedEditor?.editor.selection as TextSelection | undefined)
    ?.$cursor;
  const [linkValue, setLinkValue] = useState(
    schema.marks.link.isInSet(cursor?.marks() ?? [])?.attrs.href ?? "",
  );
  let setLink = () => {
    const value = linkValue.trim();
    const view = focusedEditor?.view;
    if (!value || !view || view.isDestroyed || !view.editable) return;
    const { doc, schema, selection, tr } = view.state;
    const link = schema.marks.link.create({ href: ensureProtocol(value) });
    const { from, to } = selection;
    const currentLink = selection.empty
      ? link.type.isInSet(selection.$from.marks())
      : undefined;
    const { start, end } = currentLink
      ? findMarkRange(doc, currentLink, from)
      : { start: from, end: to };
    if (start === end) {
      if (!allowInsert) return;
      tr.insertText(value, start).addMark(start, start + value.length, link);
    } else {
      tr.addMark(start, end, link);
    }
    tr.setSelection(TextSelection.create(tr.doc, tr.selection.to));
    undoManager.withUndoGroup(() => view.dispatch(tr));
    props.onClose();
  };

  return (
    <div className="w-full flex items-center gap-[6px]  grow">
      <LinkSmall />
      <Separator classname="h-6!" />
      <Input
        autoFocus
        className="w-full grow bg-transparent border-none outline-hidden "
        placeholder="www.example.com"
        value={linkValue}
        onChange={(e) => setLinkValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            setLink();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      />
      {/*
        TODO:
        to avoid all sort of messiness, editing any portion of link will edit the
        entire range that includes the link rather than just the link text that is selected.

        ALSO TODO:
        if there is already a link mark, the input should be prefilled with the link value
        and the check mark should be a garbage can to remove the link.

        if the user changes the link, then the button reverts to a check mark.
        */}
      <div className="flex items-center gap-3 w-4">
        <button
          disabled={!linkValue || linkValue === ""}
          className="hover:text-accent-contrast -mr-6 disabled:text-border"
          onMouseDown={(e) => {
            e.preventDefault();
            setLink();
          }}
        >
          <CheckTiny />
        </button>
      </div>
    </div>
  );
}
