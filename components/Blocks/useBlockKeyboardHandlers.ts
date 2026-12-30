import { useEffect, useRef } from "react";
import { useUIState } from "src/useUIState";
import { useEditorStates } from "src/state/useEditorState";

import { isTextBlock } from "src/utils/isTextBlock";
import { focusBlock } from "src/utils/focusBlock";
import { indent, outdent } from "src/utils/list-operations";
import { addBlockBelow, focusNewTextBlock } from "src/utils/addBlockBelow";
import { generateKeyBetween } from "fractional-indexing";
import { v7 } from "uuid";
import { BlockProps } from "./Block";
import { ReplicacheMutators, useEntity, useReplicache } from "src/replicache";
import { useEntitySetContext } from "components/EntitySetProvider";
import { Replicache } from "replicache";
import { deleteBlock } from "src/utils/deleteBlock";
import { UndoManager } from "src/undoManager";
import { groupCanvasBlockAndAddBelow } from "src/utils/groupCanvasBlock";
import { isBlockGroup, pageOfParent } from "src/utils/blockGroups";
import { elementId } from "src/utils/elementId";

export function useBlockKeyboardHandlers(
  props: BlockProps & { preview?: boolean },
  areYouSure: boolean,
  setAreYouSure: (value: boolean) => void,
) {
  let { rep, undoManager } = useReplicache();
  let entity_set = useEntitySetContext();

  let isSelected = useUIState((s) =>
    s.selectedBlocks.some((b) => b.entityID === props.entityID),
  );

  // The listener reads the latest props/state through refs so it attaches
  // once per selection instead of being torn down and re-added on every
  // render of a selected block.
  let latest = useRef({ props, entity_set, areYouSure, setAreYouSure });
  latest.current = { props, entity_set, areYouSure, setAreYouSure };

  useEffect(() => {
    // A preview copy (e.g. the list drag overlay) of a selected block must not
    // attach a second listener for the same entity.
    if (props.preview || !isSelected || !rep) return;
    let listener = async (e: KeyboardEvent) => {
      let { props, entity_set, areYouSure, setAreYouSure } = latest.current;
      // keymapping for textBlocks is handled in TextBlock/keymap
      if (e.defaultPrevented) return;
      //if no permissions, do nothing
      if (!entity_set.permissions.write) return;
      let command = {
        Tab,
        ArrowUp,
        ArrowDown,
        Backspace,
        Enter,
        Escape,
        j,
        k,
      }[e.key];

      let el = e.target as HTMLElement;
      // Keys pressed in a popup over the block belong to the popup. A block
      // edited inside a dialog still handles its own.
      let dialog = el.closest?.('[role="dialog"], [role="alertdialog"]');
      if (
        dialog &&
        !dialog.contains(
          document.getElementById(elementId.block(props.entityID).container),
        )
      )
        return;
      let inFormField =
        el.tagName === "LABEL" ||
        el.tagName === "INPUT" ||
        el.tagName === "TEXTAREA" ||
        el.tagName === "SELECT";
      if (inFormField && isTextBlock[props.type]) return;
      if (
        (inFormField || el.contentEditable === "true") &&
        !isTextBlock[props.type]
      ) {
        if ((el as HTMLInputElement).value !== "" || e.key === "Tab") return;
      }
      if (!AllowedIfTextBlock.includes(e.key) && isTextBlock[props.type])
        return;

      // withUndoGroup holds the group open until the (async) command's mutations
      // settle, so a multi-mutation command (e.g. indent/outdent) undoes as one
      // step. This replaces an earlier 100ms endGroup timeout.
      await undoManager.withUndoGroup(() =>
        command?.({
          e,
          props,
          rep,
          undoManager,
          entity_set,
          areYouSure,
          setAreYouSure,
        }),
      );
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [isSelected, rep, undoManager]);
}

type Args = {
  e: KeyboardEvent;
  props: BlockProps;
  rep: Replicache<ReplicacheMutators>;
  undoManager: UndoManager;
  entity_set: { set: string };
  areYouSure: boolean;
  setAreYouSure: (value: boolean) => void;
};

const AllowedIfTextBlock = ["Tab"];

async function Tab({ e, props, rep }: Args) {
  // if tab or shift tab, indent or outdent
  if (useUIState.getState().selectedBlocks.length > 1) return false;
  if (e.shiftKey) {
    e.preventDefault();
    await outdent(props, props.previousBlock, rep);
  } else {
    e.preventDefault();
    if (props.previousBlock) {
      await indent(props, props.previousBlock, rep);
    }
  }
}

function j(args: Args) {
  if (args.e.ctrlKey || args.e.metaKey) ArrowDown(args);
}
function ArrowDown({ e, props }: Args) {
  e.preventDefault();
  let nextBlock = props.nextBlock;
  if (nextBlock && useUIState.getState().selectedBlocks.length <= 1)
    focusBlock(nextBlock, {
      type: "top",
      left: useEditorStates.getState().lastXPosition,
    });
  if (!nextBlock) return;
}

function k(args: Args) {
  if (args.e.ctrlKey || args.e.metaKey) ArrowUp(args);
}
function ArrowUp({ e, props }: Args) {
  e.preventDefault();
  let prevBlock = props.previousBlock;
  if (prevBlock && useUIState.getState().selectedBlocks.length <= 1) {
    focusBlock(prevBlock, {
      type: "bottom",
      left: useEditorStates.getState().lastXPosition,
    });
  }
  if (!prevBlock) return;
}

let debounced: null | number = null;
async function Backspace({ e, props, rep, areYouSure, setAreYouSure }: Args) {
  // if this is a textBlock, let the textBlock/keymap handle the backspace
  // if its an input, label, or teatarea with content, do nothing (do the broswer default instead)
  let el = e.target as HTMLElement;
  if (
    el.tagName === "LABEL" ||
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.contentEditable === "true"
  ) {
    if ((el as HTMLInputElement).value !== "") return;
  }

  // if the block is a card, mailbox, rsvp, or poll...
  if (
    props.type === "card" ||
    props.type === "embedded-canvas" ||
    props.type === "mailbox" ||
    props.type === "rsvp" ||
    props.type === "poll" ||
    props.type === "table"
  ) {
    // ...and areYouSure state is false, set it to true
    if (!areYouSure) {
      e.preventDefault();
      setAreYouSure(true);
      debounced = window.setTimeout(() => {
        debounced = null;
      }, 300);
      return;
    }
    // ... and areYouSure state is true,
    // and the user is not in an input or textarea, remove it
    // if there is a page to close, close it
    if (areYouSure) {
      e.preventDefault();
      if (debounced) {
        window.clearTimeout(debounced);
        debounced = window.setTimeout(() => {
          debounced = null;
        }, 300);
        return;
      }
      return deleteBlock([props.entityID].flat(), rep);
    }
  }

  e.preventDefault();
  await rep.mutate.removeBlock({
    blockEntity: props.entityID,
    parent: props.parent,
  });
  useUIState.getState().closePage(props.entityID);
  let prevBlock = props.previousBlock;
  if (prevBlock) focusBlock(prevBlock, { type: "end" });
  else if (isBlockGroup(props.parent) && !props.nextBlock)
    useUIState.getState().setFocusedBlock({
      entityType: "page",
      entityID: pageOfParent(props.parent),
    });
}

async function Enter({ e, props, rep, entity_set, undoManager }: Args) {
  let newEntityID = v7();
  let position;
  let el = e.target as HTMLElement;
  if (
    el.tagName === "LABEL" ||
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.contentEditable === "true"
  )
    return;

  if (e.ctrlKey || e.metaKey) {
    if (props.listData) {
      rep?.mutate.toggleTodoState({
        entityID: props.entityID,
      });
    }
    return;
  }
  if (props.pageType === "canvas") {
    if (props.type === "group") return;
    await groupCanvasBlockAndAddBelow(rep, undoManager, {
      page: props.parent,
      blockEntity: props.entityID,
      newEntityID,
      permission_set: entity_set.set,
      type: "text",
    });
    focusNewTextBlock(newEntityID);
    return;
  }

  // if it's a list, create a new list item at the same depth
  if (props.listData) {
    let hasChild =
      props.nextBlock?.listData &&
      props.nextBlock.listData.depth > props.listData.depth;
    position = generateKeyBetween(
      hasChild ? null : props.position,
      props.nextPosition,
    );
    await rep?.mutate.addBlock({
      newEntityID,
      factID: v7(),
      permission_set: entity_set.set,
      parent: hasChild ? props.entityID : props.listData.parent,
      type: "text",
      position,
    });
    await rep?.mutate.assertFact({
      entity: newEntityID,
      attribute: "block/is-list",
      data: { type: "boolean", value: true },
    });
  }

  // if it's not a list, create a new block between current and next block
  if (!props.listData) {
    newEntityID = await addBlockBelow(rep, {
      parent: props.parent,
      position: props.position,
      nextPosition: props.nextPosition,
      permission_set: entity_set.set,
      type: "text",
    });
  }
  focusNewTextBlock(newEntityID);
}

function Escape({ e, props, areYouSure, setAreYouSure }: Args) {
  e.preventDefault();
  if (areYouSure) {
    setAreYouSure(false);
    focusBlock(
      { type: "card", entityID: props.entityID, parent: props.parent },
      { type: "start" },
    );
  }

  useUIState.setState({ selectedBlocks: [] });
  useUIState.setState({
    focusedEntity: { entityType: "page", entityID: pageOfParent(props.parent) },
  });
}
