"use client";

import { Fact, useEntity, useReplicache } from "src/replicache";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  BlockBodyDragContext,
  ListDragHandleContext,
  didListDragJustEnd,
  dragHandleAttr,
  useBlockBodyDrag,
  useListDragHandle,
  useListDragState,
} from "./ListDndState";
import { useIsBlockSelected, useUIState } from "src/useUIState";
import { useBlockMouseHandlers } from "./useBlockMouseHandlers";
import { useBlockKeyboardHandlers } from "./useBlockKeyboardHandlers";
import { useLongPress } from "src/hooks/useLongPress";
import { focusBlock } from "src/utils/focusBlock";
import { useHandleDrop } from "./useHandleDrop";
import { useEntitySetContext } from "components/EntitySetProvider";
import { indent, outdent } from "src/utils/list-operations";
import { toggleFold } from "src/utils/foldBlocks";
import { useIsFolded } from "components/FoldStateProvider";
import { useDrag } from "@use-gesture/react";
import { TextBlock } from "./TextBlock/index";
import { ImageBlock } from "./ImageBlock";
import { ImageGalleryBlock } from "./ImageGalleryBlock";
import { PageLinkBlock } from "./PageLinkBlock";
import { EmbeddedCanvasBlock } from "./EmbeddedCanvasBlock";
import { ExternalLinkBlock } from "./ExternalLinkBlock";
import { EmbedBlock, HTMLBlock } from "./EmbedBlock";
import { MailboxBlock } from "./MailboxBlock";
import { AreYouSure } from "./DeleteBlock";
import { useIsMobile } from "src/hooks/isMobile";
import { DateTimeBlock } from "./DateTimeBlock";
import { RSVPBlock } from "./RSVPBlock";
import { elementId } from "src/utils/elementId";
import { ButtonBlock } from "./ButtonBlock";
import { PollBlock } from "./PollBlock";
import { BlueskyPostBlock } from "./BlueskyPostBlock";
import { StandardSitePostBlock } from "./StandardSitePostBlock";
import { StandardSitePublicationBlock } from "./StandardSitePublicationBlock";
import { CheckboxChecked } from "components/Icons/CheckboxChecked";
import { CheckboxEmpty } from "components/Icons/CheckboxEmpty";
import { MathBlock } from "./MathBlock";
import { CodeBlock } from "./CodeBlock";
import { HorizontalRule } from "./HorizontalRule";
import { DrawingBlock } from "./DrawingBlock";
import { TableBlock } from "./TableBlock";
import { MembersOnlyDelimiterBlock } from "./MembersOnlyDelimiterBlock";
import { PostsListBlock } from "./PostsListBlock";
import { RecommendedPubsBlock } from "./RecommendedPubsBlock";
import { ReplyBlock } from "./ReplyBlock";
import { QuestionsBlock } from "./QuestionsBlock";
import { SubscribeBlock } from "./SubscribeBlock";
import { PostHeaderBlock } from "./PostHeaderBlock";
import { deepEquals } from "src/utils/deepEquals";
import { isTextBlock } from "src/utils/isTextBlock";
import { DeleteTiny } from "components/Icons/DeleteTiny";
import { ArrowDownTiny } from "components/Icons/ArrowDownTiny";
import { Separator } from "components/Layout";
import { moveBlockUp, moveBlockDown } from "src/utils/moveBlock";
import { deleteBlock } from "src/utils/deleteBlock";
import { CanvasLayerControls } from "components/CanvasLayerControls";
import { addBlockBelow, focusNewTextBlock } from "src/utils/addBlockBelow";
import { scanIndex } from "src/replicache/utils";
import { Blocks } from "./index";
import {
  blockSpacingClassName,
  type SpacingKind,
} from "src/utils/blockSpacing";

const SWIPE_THRESHOLD = 50;

export type Block = {
  factID: string;
  parent: string;
  position: string;
  entityID: string;
  type: Fact<"block/type">["data"]["value"];
  headingLevel?: number;
  // Ancestor heading entity IDs whose sections contain this block (outermost
  // first). The heading-folding analog of listData.path; see computeHeadingSections.
  headingPath?: string[];
  listData?: {
    checklist?: boolean;
    checked?: boolean;
    listStyle?: "ordered" | "unordered";
    listStart?: number;
    displayNumber?: number;
    path: { depth: number; entity: string }[];
    parent: string;
    depth: number;
  };
};
export type BlockProps = {
  pageType: Fact<"page/type">["data"]["value"];
  nextBlock: Block | null;
  previousBlock: Block | null;
  nextPosition: string | null;
  headingFoldable?: boolean;
  displayDepth?: number;
} & Block;

export const Block = memo(function Block(
  props: BlockProps & { preview?: boolean },
) {
  // Block handles all block level events like
  // mouse events, keyboard events and longPress, and setting AreYouSure state
  // and shared styling like padding and flex for list layouting
  let mouseHandlers = useBlockMouseHandlers(props);
  let focused = useUIState(
    (s) =>
      s.focusedEntity?.entityType === "block" &&
      s.focusedEntity.entityID === props.entityID,
  );
  let handleDrop = useHandleDrop({
    parent: props.parent,
    position: props.position,
    nextPosition: props.nextPosition,
    galleryEntity:
      props.type === "image-gallery" && focused ? props.entityID : undefined,
  });
  let entity_set = useEntitySetContext();
  let isMobile = useIsMobile();
  let { rep, undoManager } = useReplicache();

  let { longPressHandlers } = useLongPress(() => {
    focusBlock(
      { type: props.type, entityID: props.entityID, parent: props.parent },
      { type: "start" },
    );
  });

  // The dragged block and its whole subtree stay in place, dimmed, while the
  // DragOverlay carries the preview.
  let isDragSource = useListDragState(
    (s) =>
      !props.preview &&
      s.activeId !== null &&
      (s.activeId === props.entityID ||
        !!props.listData?.path.some((p) => p.entity === s.activeId)),
  );
  // Encoded as a primitive so the zustand subscription only re-renders this
  // block when its own indicator appears, moves edge, or changes depth.
  let dropIndicator = useListDragState((s) =>
    !props.preview && s.dropTarget?.entityID === props.entityID
      ? `${s.dropTarget.edge}:${s.dropTarget.depth}`
      : null,
  );

  let selected = useIsBlockSelected(props.entityID);
  let alignment = useEntity(props.entityID, "block/text-alignment")?.data.value;

  let alignmentStyle =
    props.type === "button" || props.type === "image"
      ? "justify-center"
      : "justify-start";

  if (alignment)
    alignmentStyle = {
      left: "justify-start",
      right: "justify-end",
      center: "justify-center",
      justify: "justify-start",
    }[alignment];

  let displayedAsHeading = props.type === "heading";

  let [areYouSure, setAreYouSure] = useState(false);
  useEffect(() => {
    if (!selected) {
      setAreYouSure(false);
    }
  }, [selected]);

  // THIS IS WHERE YOU SET WHETHER OR NOT AREYOUSURE IS TRIGGERED ON THE DELETE KEY
  useBlockKeyboardHandlers(props, areYouSure, setAreYouSure);

  const bindSwipe = useDrag(
    ({ last, movement: [mx], event }) => {
      if (!last) return;
      if (event && "pointerType" in event && event.pointerType !== "touch")
        return;
      if (!rep || !props.listData || !entity_set.permissions.write) return;
      if (Math.abs(mx) < SWIPE_THRESHOLD) return;
      event?.preventDefault();
      if (mx > 0) {
        if (props.previousBlock) {
          indent(props, props.previousBlock, rep, undoManager);
        }
      } else {
        outdent(props, props.previousBlock, rep, undefined, undoManager);
      }
    },
    {
      axis: "x",
      filterTaps: true,
      pointer: { touch: true },
      // Only the focused block can be swipe-indented, so that horizontal
      // swipes anywhere else pan the page carousel. Focus first, then swipe.
      enabled: isMobile && !!props.listData && focused,
    },
  );

  let baseBlock = (
    <BaseBlock
      {...props}
      areYouSure={areYouSure}
      setAreYouSure={setAreYouSure}
    />
  );
  return (
    <div
      {...(!props.preview
        ? {
            ...mouseHandlers,
            ...(!isTextBlock[props.type] && longPressHandlers),
            ...bindSwipe(),
          }
        : {})}
      id={
        !props.preview ? elementId.block(props.entityID).container : undefined
      }
      onDragOver={
        !props.preview && entity_set.permissions.write
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
            }
          : undefined
      }
      onDrop={
        !props.preview && entity_set.permissions.write ? handleDrop : undefined
      }
      className={`
        blockWrapper group/blockWrapper relative
        flex flex-row gap-2
        px-3 sm:px-4

        z-1 w-full
        ${isDragSource ? "opacity-30" : ""}
        ${props.listData && focused ? "touch-pan-y" : ""}
      ${alignmentStyle}
      ${blockSpacingClassName({
        kind: spacingKind(props),
        headingLevel: props.headingLevel,
        previous: props.previousBlock
          ? spacingKind(props.previousBlock)
          : undefined,
        isFirst: !props.listData && !props.previousBlock,
        isLast: !props.nextBlock,
        isListItem: !!props.listData,
      })}
      ${
        // A published list closes with its <ul>'s bottom padding, which,
        // unlike a margin, adds to the next block's top margin. min-h-9 keeps
        // the 28px row on top of that padding.
        props.listData && !props.nextBlock?.listData ? "pb-2 min-h-9!" : ""
      }
      ${props.listData ? "isListItem" : ""}`}
    >
      {!props.preview && <BlockMultiselectIndicator {...props} />}
      {!props.preview &&
        entity_set.permissions.write &&
        props.pageType === "doc" &&
        !props.listData &&
        !isTextBlock[props.type] &&
        !(props.previousBlock && isTextBlock[props.previousBlock.type]) && (
          <InsertTextAboveGap
            parent={props.parent}
            entityID={props.entityID}
            position={props.position}
          />
        )}
      {dropIndicator && <ListDropIndicator indicator={dropIndicator} />}
      {props.preview || !entity_set.permissions.write ? (
        baseBlock
      ) : (
        <BlockListDnd
          entityID={props.entityID}
          isListItem={!!props.listData}
          bodyDraggable={!isTextBlock[props.type]}
        >
          {baseBlock}
        </BlockListDnd>
      )}
    </div>
  );
}, deepEqualsBlockProps);

// Registers the block as a draggable and a drop target, and hands the
// activator down to its handles: the ListMarker through ListDragHandleContext
// and, for blocks that aren't text editors, the body through
// BlockBodyDragContext (read by BlockLayout). Lives in its own leaf component
// because dnd-kit's hooks re-render their consumers on every `over` change
// during a drag: everything they touch here is memoized, so the block subtree
// (passed through as `children`) bails out and only this wiring re-renders.
// The measured node is an inset overlay div rather than the block wrapper
// itself for the same reason.
const BlockListDnd = (props: {
  entityID: string;
  isListItem: boolean;
  bodyDraggable: boolean;
  children: React.ReactNode;
}) => {
  let draggable = useDraggable({
    id: props.entityID,
    disabled: !props.isListItem && !props.bodyDraggable,
  });
  let droppable = useDroppable({ id: props.entityID });
  let setNodeRef = useCallback(
    (el: HTMLElement | null) => {
      draggable.setNodeRef(el);
      droppable.setNodeRef(el);
    },
    [draggable.setNodeRef, droppable.setNodeRef],
  );
  let { attributes, listeners, setActivatorNodeRef } = draggable;
  let dragHandle = useMemo(
    () =>
      props.isListItem ? { attributes, listeners, setActivatorNodeRef } : null,
    [props.isListItem, attributes, listeners, setActivatorNodeRef],
  );
  return (
    <>
      <div
        ref={setNodeRef}
        className="absolute inset-0 pointer-events-none"
        aria-hidden
      />
      <ListDragHandleContext.Provider value={dragHandle}>
        <BlockBodyDragContext.Provider
          value={props.bodyDraggable ? listeners : null}
        >
          {props.children}
        </BlockBodyDragContext.Provider>
      </ListDragHandleContext.Provider>
    </>
  );
};

// The line marking where a dragged list item will drop, drawn on the edge of
// the adjacent block and indented to the depth the item will land at.
const ListDropIndicator = (props: { indicator: string }) => {
  let [edge, depth] = props.indicator.split(":");
  return (
    <div
      className={`listDropIndicator pointer-events-none absolute left-3 right-3 sm:left-4 sm:right-4 z-10 h-[3px] rounded-full bg-accent-contrast ${
        edge === "top" ? "-top-[2px]" : "-bottom-[2px]"
      }`}
      style={{
        marginLeft: `calc(${parseInt(depth, 10) - 1} * var(--list-marker-width))`,
      }}
    />
  );
};

// The gap above a non-text block that has no text block above it (e.g. an
// image first on the page, or two embeds in a row) otherwise belongs to the
// block itself, leaving nowhere to click to write there. Spans the whole gap:
// the previous block's pb-2 plus this block's pt-1, or the first block's mt-2.
const InsertTextAboveGap = (props: {
  parent: string;
  entityID: string;
  position: string;
}) => {
  let { rep } = useReplicache();
  let entity_set = useEntitySetContext();
  return (
    <div
      className="insertTextAboveGap group/gap absolute left-0 right-0 -top-2 h-3 cursor-text flex items-center px-3 sm:px-4"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={async (e) => {
        e.stopPropagation();
        if (!rep) return;
        let siblings = (
          await rep.query((tx) => scanIndex(tx).eav(props.parent, "card/block"))
        ).sort((a, b) => (a.data.position > b.data.position ? 1 : -1));
        let index = siblings.findIndex((s) => s.data.value === props.entityID);
        let newEntityID = await addBlockBelow(rep, {
          parent: props.parent,
          position: siblings[index - 1]?.data.position || null,
          nextPosition: props.position,
          permission_set: entity_set.set,
          type: "text",
        });
        focusNewTextBlock(newEntityID);
      }}
    >
      <div className="h-0.5 w-full rounded-full bg-border opacity-0 group-hover/gap:opacity-100" />
    </div>
  );
};

// Everything the Block render tree reads off its props. headingLevel /
// headingPath / listData.checked / listData.listStart are deliberately not
// compared: they're re-fetched via useEntity or unused by this subtree.
function deepEqualsBlockProps(
  prevProps: BlockProps & { preview?: boolean },
  nextProps: BlockProps & { preview?: boolean },
): boolean {
  const scalarKeys = [
    "pageType",
    "entityID",
    "parent",
    "position",
    "factID",
    "type",
    "nextPosition",
    "headingFoldable",
    "displayDepth",
    "preview",
  ] as const;
  if (scalarKeys.some((k) => prevProps[k] !== nextProps[k])) return false;

  if (!listDataEquals(prevProps.listData, nextProps.listData)) return false;

  return (
    neighborEquals(prevProps.nextBlock, nextProps.nextBlock) &&
    neighborEquals(prevProps.previousBlock, nextProps.previousBlock)
  );
}

function listDataEquals(prev: Block["listData"], next: Block["listData"]) {
  if (prev === next) return true;
  if (!prev || !next) return false;
  return (
    prev.checklist === next.checklist &&
    prev.parent === next.parent &&
    prev.depth === next.depth &&
    prev.displayNumber === next.displayNumber &&
    prev.listStyle === next.listStyle &&
    prev.path.length === next.path.length &&
    prev.path.every(
      (p, i) =>
        p.depth === next.path[i].depth && p.entity === next.path[i].entity,
    )
  );
}

function neighborEquals(prev: Block | null, next: Block | null) {
  if (prev === next) return true;
  if (!prev || !next) return false;
  return (
    prev.factID === next.factID &&
    prev.parent === next.parent &&
    prev.position === next.position &&
    prev.entityID === next.entityID &&
    prev.type === next.type &&
    deepEquals(prev.listData, next.listData)
  );
}

export const BaseBlock = (
  props: BlockProps & {
    preview?: boolean;
    areYouSure?: boolean;
    setAreYouSure?: (value: boolean) => void;
  },
) => {
  // BaseBlock renders the actual block content, delete states, controls spacing between block and list markers
  let BlockTypeComponent = BlockTypeComponents[props.type];

  if (!BlockTypeComponent) return <div>unknown block</div>;
  return (
    <>
      {props.headingFoldable && <HeadingFoldButton {...props} />}
      {props.listData && <ListMarker {...props} />}
      {props.areYouSure ? (
        <AreYouSure
          closeAreYouSure={() =>
            props.setAreYouSure && props.setAreYouSure(false)
          }
          type={props.type}
          entityID={props.entityID}
        />
      ) : (
        <BlockTypeComponent {...props} preview={props.preview} />
      )}
    </>
  );
};

const BlockTypeComponents: {
  [K in Fact<"block/type">["data"]["value"]]: React.ComponentType<
    BlockProps & { preview?: boolean }
  >;
} = {
  code: CodeBlock,
  math: MathBlock,
  card: PageLinkBlock,
  "embedded-canvas": EmbeddedCanvasBlock,
  text: TextBlock,
  blockquote: TextBlock,
  heading: TextBlock,
  image: ImageBlock,
  "image-gallery": ImageGalleryBlock,
  link: ExternalLinkBlock,
  embed: EmbedBlock,
  html: HTMLBlock,
  mailbox: MailboxBlock,
  datetime: DateTimeBlock,
  rsvp: RSVPBlock,
  button: ButtonBlock,
  poll: PollBlock,
  "bluesky-post": BlueskyPostBlock,
  "standard-site-post": StandardSitePostBlock,
  "standard-site-publication": StandardSitePublicationBlock,
  "horizontal-rule": HorizontalRule,
  "members-only-delimiter": MembersOnlyDelimiterBlock,
  "posts-list": PostsListBlock,
  "recommended-pubs": RecommendedPubsBlock,
  reply: ReplyBlock,
  questions: QuestionsBlock,
  signup: SubscribeBlock,
  "post-header": PostHeaderBlock,
  group: GroupBlock,
  drawing: DrawingBlock,
  table: TableBlock,
};

// Only rendered on canvases. The Blocks list pads each block for a page; pull
// it back out so a block keeps its place on the canvas when it becomes the
// first block of a group.
function GroupBlock(props: React.ComponentProps<typeof BaseBlock>) {
  let focusedBlock = useUIState((s) =>
    s.focusedEntity?.entityType === "block" &&
    (s.focusedEntity.entityID === props.entityID ||
      s.focusedEntity.parent === props.entityID)
      ? s.focusedEntity.entityID
      : null,
  );
  let focusedType = useEntity(focusedBlock, "block/type")?.data.value;
  // Any other child brings an options bar of its own.
  let showOptions =
    focusedBlock === props.entityID ||
    (!!focusedType && isTextBlock[focusedType]);
  return (
    <div className="canvasBlockGroup relative -mx-3 sm:-mx-4">
      {focusedBlock && (
        // Drawn around the children's text box, where a selected lone canvas
        // block draws its border.
        <div className="canvasBlockGroupFrame absolute -inset-y-px inset-x-[11px] sm:inset-x-[15px] pointer-events-none bg-bg-page block-border-selected">
          {showOptions && !props.preview && (
            <NonTextBlockOptions
              block={props}
              optionsClassName="pointer-events-auto"
              areYouSure={props.areYouSure}
              setAreYouSure={props.setAreYouSure}
            />
          )}
        </div>
      )}
      <Blocks entityID={props.entityID} group preview={props.preview} />
    </div>
  );
}

function spacingKind(block: Pick<Block, "type" | "listData">): SpacingKind {
  if (block.type === "blockquote") return "blockquote";
  if (block.listData) return "list";
  if (block.type === "heading") return "heading";
  if (block.type === "horizontal-rule") return "horizontal-rule";
  return "other";
}

const BlockMultiselectIndicator = (props: BlockProps) => {
  let first = props.previousBlock === null;

  // One packed primitive selector instead of three array scans: null when not
  // multiselected, otherwise which neighbors are also selected (for corner
  // rounding).
  let multiselectState = useUIState((s) => {
    if (
      s.selectedBlocks.length <= 1 ||
      !s.selectedBlocks.some((b) => b.entityID === props.entityID)
    )
      return null;
    let next = s.selectedBlocks.some(
      (b) => b.entityID === props.nextBlock?.entityID,
    );
    let prev = s.selectedBlocks.some(
      (b) => b.entityID === props.previousBlock?.entityID,
    );
    return `${next ? "n" : ""}${prev ? "p" : ""}`;
  });

  if (multiselectState !== null)
    return (
      <div
        className={`
          blockSelectionBG multiselected selected
          pointer-events-none
          bg-border-light
          absolute right-2 left-2 -bottom-1
          ${first ? "top-0" : "-top-1"}
          ${!multiselectState.includes("p") && "rounded-t-md"}
          ${!multiselectState.includes("n") && "rounded-b-md"}
          `}
      />
    );
};

export const BlockLayout = (props: {
  isSelected: boolean;
  children: React.ReactNode;
  className?: string;
  optionsClassName?: string;
  hasBackground?: "accent" | "page";
  borderOnHover?: boolean;
  hasAlignment?: boolean;
  areYouSure?: boolean;
  setAreYouSure?: (value: boolean) => void;
  extraOptions?: React.ReactNode;
}) => {
  let bodyDrag = useBlockBodyDrag();
  return (
    <div
      className={`nonTextBlockAndControls relative ${props.hasAlignment ? "w-fit" : "w-full"} ${bodyDrag ? "[-webkit-touch-callout:none]" : ""}`}
      {...(bodyDrag ? dragHandleAttr("body") : {})}
      onPointerDown={
        bodyDrag
          ? (e) => {
              if (
                (e.target as Element).closest(
                  "button, a, input, textarea, select, [contenteditable], [data-draggable], [data-table-block]",
                )
              )
                return;
              bodyDrag.onPointerDown?.(e);
            }
          : undefined
      }
    >
      <div
        className={`nonTextBlock ${props.className} p-2 sm:p-3 overflow-hidden
        ${props.hasAlignment ? "w-fit" : "w-full"}
         ${props.isSelected ? "block-border-selected " : "block-border"}
         ${props.borderOnHover && "hover:border-accent-contrast! hover:outline-accent-contrast! focus-within:border-accent-contrast! focus-within:outline-accent-contrast!"}
        ${
          props.hasBackground === "accent"
            ? "bg-[var(--accent-light)]"
            : props.hasBackground === "page"
              ? "bg-page"
              : "transparent"
        }
        `}
      >
        {/* A block's own list marker sits beside its body, so any ListMarker
            rendered inside (a page link's preview of its page's title) must
            not inherit the handle and pick this block up. */}
        <ListDragHandleContext.Provider value={null}>
          {props.children}
        </ListDragHandleContext.Provider>
      </div>
      {props.isSelected && (
        <NonTextBlockOptions
          optionsClassName={props.optionsClassName}
          areYouSure={props.areYouSure}
          setAreYouSure={props.setAreYouSure}
          extraOptions={props.extraOptions}
        />
      )}
    </div>
  );
};

let debounced: null | number = null;

const NonTextBlockOptions = (props: {
  areYouSure?: boolean;
  setAreYouSure?: (value: boolean) => void;
  optionsClassName?: string;
  extraOptions?: React.ReactNode;
  // The block the bar acts on, when that isn't the focused one: a canvas
  // group shows the bar while one of its children has focus.
  block?: { entityID: string; parent: string };
}) => {
  let { rep, undoManager } = useReplicache();
  let entity_set = useEntitySetContext();
  let focusedEntity = useUIState((s) => s.focusedEntity);
  let block =
    props.block ??
    (focusedEntity?.entityType === "block" ? focusedEntity : undefined);
  let pageType = useEntity(block?.parent || null, "page/type");

  let isMultiselected = useUIState((s) => s.selectedBlocks.length > 1);
  if (!block) return;

  if (isMultiselected) return;
  if (!entity_set.permissions.write) return null;
  let { entityID, parent } = block;

  return (
    <div
      className={`flex gap-1 absolute -top-[25px] right-2 pb-0.5 pt-1 px-1 rounded-t-md bg-border text-bg-page ${props.optionsClassName}`}
    >
      {pageType?.data.value === "canvas" ? (
        <CanvasLayerControls parent={parent} entityID={entityID} />
      ) : (
        <>
          <button
            onClick={async (e) => {
              e.stopPropagation();

              if (!rep) return;
              await moveBlockDown(rep, entity_set.set);
            }}
          >
            <ArrowDownTiny />
          </button>
          <button
            onClick={async (e) => {
              e.stopPropagation();

              if (!rep) return;
              await moveBlockUp(rep);
            }}
          >
            <ArrowDownTiny className="rotate-180" />
          </button>
        </>
      )}
      <Separator classname="border-bg-page! h-4! mx-0.5" />
      {props.extraOptions && (
        <>
          {props.extraOptions}{" "}
          <Separator classname="border-bg-page! h-4! mx-0.5" />
        </>
      )}
      <button
        onClick={async (e) => {
          e.stopPropagation();
          if (!rep) return;
          // deleteBlock works out what to focus next from the focused block.
          useUIState.getState().focusAndSelectBlock({ entityID, parent });

          if (props.areYouSure !== undefined && props.setAreYouSure) {
            if (!props.areYouSure) {
              props.setAreYouSure(true);
              debounced = window.setTimeout(() => {
                debounced = null;
              }, 300);
              return;
            }

            if (props.areYouSure) {
              if (debounced) {
                window.clearTimeout(debounced);
                debounced = window.setTimeout(() => {
                  debounced = null;
                }, 300);
                return;
              }
              await deleteBlock([entityID], rep, undoManager);
            }
          } else {
            await deleteBlock([entityID], rep, undoManager);
          }
        }}
      >
        <DeleteTiny />
      </button>
    </div>
  );
};

const HeadingFoldButton = (props: { entityID: string }) => {
  let { rep } = useReplicache();
  let folded = useIsFolded(props.entityID);
  let headingLevel = useEntity(props.entityID, "block/heading-level")?.data
    .value;
  let top =
    headingLevel === 1
      ? "top-[12px]"
      : headingLevel === 2
        ? "top-[7px]"
        : "top-[4px]";
  return (
    <button
      className={`headingFoldButton absolute -left-1 ${top} p-0.5 pl-[3px] rounded-r-full text-bg-page  transition-opacity
        ${
          folded
            ? "opacity-100 bg-accent-contrast"
            : "opacity-0 sm:group-hover/blockWrapper:opacity-100 bg-border "
        }`}
      onClick={() => toggleFold(rep, props.entityID)}
    >
      <ArrowDownTiny
        className={`transition-transform ${folded ? "-rotate-90" : ""}`}
        width={12}
        height={12}
      />
    </button>
  );
};

export const ListMarker = (
  props: Block & {
    previousBlock?: Block | null;
    nextBlock?: Block | null;
    displayDepth?: number;
  } & {
    className?: string;
  },
) => {
  let checklist = useEntity(props.entityID, "block/check-list");
  let listStyle = useEntity(props.entityID, "block/list-style");
  let headingLevel = useEntity(props.entityID, "block/heading-level")?.data
    .value;
  let children = useEntity(props.entityID, "card/block");
  let folded = useIsFolded(props.entityID) && children.length > 0;

  let depth = props.displayDepth ?? props.listData?.depth;
  let { permissions } = useEntitySetContext();
  let { rep } = useReplicache();
  let dragHandle = useListDragHandle();

  let [editingNumber, setEditingNumber] = useState(false);
  let [numberInputValue, setNumberInputValue] = useState("");
  useEffect(() => {
    if (!editingNumber) {
      setNumberInputValue("");
    }
  }, [editingNumber]);

  const handleNumberSave = async () => {
    if (!rep || !props.listData) return;

    const newNumber = parseInt(numberInputValue, 10);
    if (isNaN(newNumber) || newNumber < 1) {
      setEditingNumber(false);
      return;
    }

    const currentDisplay = props.listData.displayNumber || 1;

    if (newNumber === currentDisplay) {
      // Remove override if it matches the computed number
      await rep.mutate.retractAttribute({
        entity: props.entityID,
        attribute: "block/list-number",
      });
    } else {
      await rep.mutate.assertFact({
        entity: props.entityID,
        attribute: "block/list-number",
        data: { type: "number", value: newNumber },
      });
    }

    setEditingNumber(false);
  };

  return (
    <div
      className={`shrink-0  flex justify-end items-center h-3 z-1
                  ${props.className}
                  ${
                    props.type === "heading"
                      ? headingLevel === 3
                        ? "pt-[12px]"
                        : headingLevel === 2
                          ? "pt-[15px]"
                          : "pt-[20px]"
                      : "pt-[12px]"
                  }
            `}
      style={{
        width:
          depth &&
          `calc(${depth} * ${`var(--list-marker-width) ${checklist ? " + 20px" : ""} - 6px`} `,
      }}
    >
      <button
        ref={dragHandle?.setActivatorNodeRef}
        {...dragHandle?.attributes}
        {...dragHandle?.listeners}
        {...(dragHandle ? dragHandleAttr("marker") : {})}
        onPointerDown={(e) => {
          dragHandle?.listeners?.onPointerDown?.(e);
          // Keep the hold from also triggering the block wrapper's own
          // long-press/swipe handlers while the drag sensor's delay runs.
          if (dragHandle) e.stopPropagation();
        }}
        onClick={() => {
          if (didListDragJustEnd()) return;
          if (children.length > 0) toggleFold(rep, props.entityID);
        }}
        className={`listMarker group/list-marker ${listStyle?.data.value === "ordered" ? "" : "px-3 py-2"} ${children.length > 0 ? "cursor-pointer" : "cursor-default"} ${dragHandle ? "touch-none select-none" : ""}`}
      >
        {listStyle?.data.value === "ordered" ? (
          editingNumber ? (
            <input
              type="text"
              value={numberInputValue}
              onChange={(e) => setNumberInputValue(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onBlur={handleNumberSave}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleNumberSave();
                } else if (e.key === "Escape") {
                  setEditingNumber(false);
                }
              }}
              autoFocus
              className="text-secondary font-normal text-right min-w-[2rem] w-[2rem] border border-border rounded-md px-1 py-0.5 focus:border-tertiary focus:outline-solid focus:outline-tertiary focus:outline-2 focus:outline-offset-1"
            />
          ) : (
            <div
              className="text-secondary font-normal text-right w-[2rem] cursor-pointer hover:text-primary"
              onClick={(e) => {
                e.stopPropagation();
                if (permissions.write && listStyle?.data.value === "ordered") {
                  setNumberInputValue(
                    String(props.listData?.displayNumber || 1),
                  );
                  setEditingNumber(true);
                }
              }}
            >
              {props.listData?.displayNumber || 1}.
            </div>
          )
        ) : (
          <div
            className={`h-[5px] w-[5px] rounded-full bg-secondary shrink-0 right-0 outline  outline-offset-1
                        ${
                          folded
                            ? "outline-secondary"
                            : ` ${children.length > 0 ? "sm:group-hover/list-marker:outline-secondary outline-transparent" : "outline-transparent"}`
                        }`}
          />
        )}
      </button>
      {checklist && (
        <button
          onClick={() => {
            if (permissions.write)
              rep?.mutate.assertFact({
                entity: props.entityID,
                attribute: "block/check-list",
                data: { type: "boolean", value: !checklist.data.value },
              });
          }}
          className={`pr-2 ${checklist?.data.value ? "text-accent-contrast" : "text-border"} ${permissions.write ? "cursor-default" : ""}`}
        >
          {checklist?.data.value ? <CheckboxChecked /> : <CheckboxEmpty />}
        </button>
      )}
    </div>
  );
};
