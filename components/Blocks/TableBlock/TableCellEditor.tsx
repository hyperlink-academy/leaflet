"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { EditorState, TextSelection } from "prosemirror-state";
import { Slice } from "prosemirror-model";
import { EditorView, type MarkViewConstructor } from "prosemirror-view";
import { toggleMark } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { ySyncPlugin, ySyncPluginKey } from "y-prosemirror";
import { UndoManager as YUndoManager, encodeStateAsUpdate } from "yjs";
import { fromByteArray } from "base64-js";
import { useReplicache } from "src/replicache";
import { useEditorStates } from "src/state/useEditorState";
import { betterIsUrl } from "src/utils/isURL";
import { positionAtEditorEdge } from "src/utils/prosemirror/positionAtEditorEdge";
import {
  commentIDs,
  stripCommentMarks,
  stripFootnoteRefs,
} from "../TextBlock/stripCommentMarks";
import {
  parseTableClipboard,
  safeLink,
  tableCellDocument,
  type TableGrid,
} from "src/utils/paste/tableClipboard";
import { schema } from "../TextBlock/schema";
import { inlineEditorPlugins } from "../TextBlock/inlineEditorPlugins";
import {
  useStaleClient,
  stampDocSchemaVersion,
} from "../TextBlock/schemaVersion";
import { useCollabText } from "../TextBlock/useCollabText";
import { commentDraftPlugin } from "../TextBlock/commentDraftPlugin";
import { revealCaretAfterKeyboard } from "src/utils/prosemirror/revealCaretAfterKeyboard";
import { useLinkPopoverStore } from "components/LinkPopover";
import { useEditorCommentDraftStore } from "components/EditorComments/editorCommentStores";

export type Navigation =
  | "Tab"
  | "Shift-Tab"
  | "Enter"
  | "Escape"
  | "Delete"
  | "ArrowLeft"
  | "ArrowRight"
  | "ArrowUp"
  | "ArrowDown";

export type NavigateCell = (direction: Navigation, extend?: boolean) => boolean;

export type CellCaret =
  | "start"
  | "end"
  | { type: "top" | "bottom"; left: number }
  | { type: "point"; left: number; top: number };

export function TableCellEditor(props: {
  cell: string;
  table?: string;
  caret?: CellCaret;
  label: string;
  comments?: string;
  onNavigate: NavigateCell;
  onPaste: (grid: TableGrid | "too-large") => void;
  editorRef: React.RefObject<EditorView | null>;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const { rep, undoManager } = useReplicache();
  const { yText, cursorPlugin, overlay } = useCollabText(props.cell);
  const markViews = useMemo<Record<string, MarkViewConstructor>>(() => {
    const enabled = new Set(props.comments?.split(" ") ?? []);
    return {
      comment(mark) {
        const dom = document.createElement("span");
        const ids = (mark.attrs.commentID as string)
          .split(" ")
          .filter((id) => enabled.has(id));
        if (ids.length) {
          dom.className = "comment-anchor";
          dom.dataset.commentId = ids.join(" ");
        }
        return { dom };
      },
    };
  }, [props.comments]);
  const latestMarkViews = useRef(markViews);
  latestMarkViews.current = markViews;
  useLayoutEffect(() => {
    if (!mount.current) return;
    const history = new YUndoManager(yText, {
      trackedOrigins: new Set([ySyncPluginKey]),
      captureTimeout: 0,
    });
    const persist = async () => {
      if (useStaleClient.getState().stale) return;
      const doc = yText.doc!;
      stampDocSchemaVersion(doc);
      await rep?.mutate.assertFact({
        ignoreUndo: true,
        entity: props.cell,
        attribute: "block/text",
        data: { type: "text", value: fromByteArray(encodeStateAsUpdate(doc)) },
      });
    };
    let groupingAnchorDeletion = false;
    const record = (event: { origin: unknown; type: "undo" | "redo" }) => {
      if (event.origin !== ySyncPluginKey || event.type !== "undo") return;
      const edit = {
        undo: async () => {
          history.undo();
          await persist();
        },
        redo: async () => {
          history.redo();
          await persist();
        },
      };
      if (groupingAnchorDeletion) undoManager.add(edit);
      else undoManager.addGrouped(edit, props.cell);
    };
    history.on("stack-item-added", record);
    const arrow =
      (
        direction: "left" | "right" | "up" | "down",
        key: Navigation,
        extend = false,
      ) =>
      (state: EditorState, _dispatch: unknown, view?: EditorView) => {
        if (!view || (!extend && !state.selection.empty)) return false;
        const { $head } = state.selection;
        // A vertical step on the last visual line can still extend the
        // text selection to the end of the cell.
        const atEdge =
          extend && direction === "up"
            ? $head.parentOffset === 0
            : extend && direction === "down"
              ? $head.parentOffset === $head.parent.content.size
              : view.endOfTextblock(direction, state);
        return atEdge && latest.current.onNavigate(key, extend);
      };
    const state = EditorState.create({
      schema,
      plugins: [
        ySyncPlugin(yText),
        cursorPlugin,
        revealCaretAfterKeyboard,
        commentDraftPlugin,
        keymap({
          Tab: () => latest.current.onNavigate("Tab"),
          "Shift-Tab": () => latest.current.onNavigate("Shift-Tab"),
          Enter: () => latest.current.onNavigate("Enter"),
          Escape: () => latest.current.onNavigate("Escape"),
          "Mod-`": toggleMark(schema.marks.code),
          ArrowLeft: arrow("left", "ArrowLeft"),
          ArrowRight: arrow("right", "ArrowRight"),
          ArrowUp: arrow("up", "ArrowUp"),
          ArrowDown: arrow("down", "ArrowDown"),
          "Shift-ArrowLeft": arrow("left", "ArrowLeft", true),
          "Shift-ArrowRight": arrow("right", "ArrowRight", true),
          "Shift-ArrowUp": arrow("up", "ArrowUp", true),
          "Shift-ArrowDown": arrow("down", "ArrowDown", true),
        }),
        ...inlineEditorPlugins(),
      ],
    });
    const view = new EditorView(
      { mount: mount.current },
      {
        state,
        markViews: latestMarkViews.current,
        transformCopied: (slice) => stripFootnoteRefs(stripCommentMarks(slice)),
        attributes: {
          "aria-label": latest.current.label,
          "data-table-cell-id": props.cell,
        },
        dispatchTransaction(this: EditorView, transaction) {
          const before = this.state.doc;
          const next = this.state.apply(transaction);
          const update = () => {
            this.updateState(next);
            updateEditorState(this);
          };
          if (
            !transaction.docChanged ||
            transaction.getMeta(ySyncPluginKey)?.isChangeOrigin ||
            transaction.getMeta("bulkOp")
          )
            return update();

          const remaining = commentIDs(next.doc);
          const removed = [...commentIDs(before)].filter(
            (id) => !remaining.has(id),
          );
          if (!removed.length || !rep) return update();

          void undoManager.withUndoGroup(async () => {
            groupingAnchorDeletion = true;
            try {
              update();
            } finally {
              groupingAnchorDeletion = false;
            }
            for (const commentEntityID of removed)
              await rep.mutate.deleteEditorComment({
                blockID: props.cell,
                commentEntityID,
              });
          });
        },
        handlePaste(view, event) {
          const html = event.clipboardData?.getData("text/html") ?? "";
          const tsv =
            event.clipboardData?.getData("text/tab-separated-values") ?? "";
          const text = event.clipboardData?.getData("text/plain") ?? "";
          const grid = parseTableClipboard(html, tsv || text, !!tsv);
          if (grid) {
            latest.current.onPaste(grid);
            return true;
          }
          const { selection, tr } = view.state;
          if (!selection.empty && safeLink(text) && betterIsUrl(text)) {
            const link = schema.marks.link.create({ href: text });
            view.dispatch(tr.addMark(selection.from, selection.to, link));
            return true;
          }
          if (!html && !text) return false;
          const container = document.createElement("div");
          if (html) {
            const doc = new DOMParser().parseFromString(html, "text/html");
            for (const node of Array.from(doc.body.childNodes))
              container.appendChild(node);
          } else {
            for (const line of text.split(/\r\n?|\n/)) {
              const paragraph = document.createElement("p");
              paragraph.textContent = line;
              container.appendChild(paragraph);
            }
          }
          const parsed = tableCellDocument(container);
          const slice = new Slice(parsed.firstChild!.content, 0, 0);
          view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
          return true;
        },
        clipboardTextSerializer(slice) {
          return slice.content.textBetween(
            0,
            slice.content.size,
            "\n",
            (node) =>
              node.type.name === "hard_break" ? "\n" : node.attrs.text ?? "",
          );
        },
        handleKeyDown(view, event) {
          if (
            (event.key !== "Backspace" && event.key !== "Delete") ||
            event.repeat ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            view.composing ||
            !view.state.selection.empty ||
            view.state.doc.firstChild?.content.size !== 0
          )
            return false;
          return latest.current.onNavigate("Delete");
        },
      },
    );
    function updateEditorState(view: EditorView) {
      useEditorStates.setState((state) => ({
        editorStates: {
          ...state.editorStates,
          [props.cell]: { view, editor: view.state },
          ...(props.table && { [props.table]: { view, editor: view.state } }),
        },
      }));
    }
    updateEditorState(view);
    props.editorRef.current = view;
    const caret = latest.current.caret;
    if (typeof caret !== "object" || caret.type !== "point")
      view.dom.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    const doc = view.state.doc;
    if (caret === "end" || typeof caret === "object") {
      const pos =
        typeof caret === "object"
          ? caret.type === "point"
            ? view.posAtCoords(caret)
            : positionAtEditorEdge(view, caret)
          : null;
      view.dispatch(
        view.state.tr.setSelection(
          pos
            ? TextSelection.near(doc.resolve(pos.pos))
            : caret === "end" || caret.type === "bottom"
              ? TextSelection.atEnd(doc)
              : TextSelection.atStart(doc),
        ),
      );
    }
    view.focus();
    return () => {
      history.off("stack-item-added", record);
      // Global undo callbacks still own the history after the view unmounts.
      if (props.editorRef.current === view) props.editorRef.current = null;
      if (useEditorCommentDraftStore.getState().draft?.blockID === props.cell)
        useEditorCommentDraftStore.setState({ draft: null });
      useEditorStates.setState((state) => {
        if (state.editorStates[props.cell]?.view !== view) return state;
        const { [props.cell]: _, ...editorStates } = state.editorStates;
        if (props.table && editorStates[props.table]?.view === view)
          delete editorStates[props.table];
        return { editorStates };
      });
      const popover = useLinkPopoverStore.getState();
      if (popover.anchorElement && view.dom.contains(popover.anchorElement))
        popover.close();
      view.destroy();
    };
  }, [
    yText,
    cursorPlugin,
    props.cell,
    props.table,
    props.editorRef,
    rep,
    undoManager,
  ]);
  useLayoutEffect(() => {
    const view = props.editorRef.current;
    if (view && view.dom.getAttribute("aria-label") !== props.label)
      view.setProps({
        attributes: {
          "aria-label": props.label,
          "data-table-cell-id": props.cell,
        },
      });
  }, [props.editorRef, props.label, props.cell]);

  useLayoutEffect(() => {
    const view = props.editorRef.current;
    if (view && view.props.markViews !== markViews)
      view.setProps({ markViews });
  }, [props.editorRef, markViews]);

  return (
    <div className="relative min-h-5">
      {overlay}
      <div
        ref={mount}
        data-table-cell-content
        className="tableCellEditor min-h-5 whitespace-pre-wrap outline-none [-webkit-touch-callout:default]"
      />
    </div>
  );
}
