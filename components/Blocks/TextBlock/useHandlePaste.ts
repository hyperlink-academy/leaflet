import { MutableRefObject, useCallback } from "react";
import { ReplicacheMutators, useReplicache } from "src/replicache";
import { EditorView } from "prosemirror-view";
import {
  restoreEditorState,
  setEditorState,
  useEditorStates,
} from "src/state/useEditorState";
import { Node as ProsemirrorNode } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { schema } from "./schema";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { addImage, prepareImage } from "src/utils/addImage";
import { BlockProps } from "../Block";
import { focusBlock } from "src/utils/focusBlock";
import { useEntitySetContext } from "components/EntitySetProvider";
import { v7 } from "uuid";
import { Replicache } from "replicache";
import { markdownToHtml } from "src/htmlMarkdownParsers";
import { betterIsUrl } from "src/utils/isURL";
import { TextSelection } from "prosemirror-state";
import { UndoManager } from "src/undoManager";
import type { FactInput } from "src/replicache/mutations";
import {
  buildBlocksFromElements,
  buildTableBlock,
  parsePasteHTMLToElements,
  type BuildResult,
  type BlockType,
  type BuiltBlock,
} from "src/utils/paste/htmlToBlocks";
import { resolveCopiedFootnoteRefs } from "src/utils/paste/resolveCopiedFootnoteRefs";
import { renderFootnoteDefHTML } from "src/utils/renderFootnoteDefHTML";
import { scanIndex } from "src/replicache/utils";
import { groupCanvasBlock } from "src/utils/groupCanvasBlock";
import { addGalleryImages } from "../ImageGalleryBlock/addGalleryImages";
import { useClipboardDestination } from "../useClipboardDestination";
import { usePasteNotice } from "../usePasteNotice";
import { isBlockGroup, pageOfParent } from "src/utils/blockGroups";
import { hasLeafletClipboardMarkup } from "src/utils/paste/clipboardBlocks";
import {
  hydrateBlueskyPosts,
  stageBlueskyPostLinks,
} from "src/utils/paste/hydrateBlueskyPosts";
import { parseTableClipboard } from "src/utils/paste/tableClipboard";

export const useHandlePaste = (
  entityID: string,
  propsRef: MutableRefObject<BlockProps>,
) => {
  let { rep, undoManager } = useReplicache();
  let entity_set = useEntitySetContext();
  const getDestination = useClipboardDestination();
  const notifyPaste = usePasteNotice();
  return useCallback(
    (view: EditorView, e: ClipboardEvent) => {
      if (!rep) return;
      if (!e.clipboardData) return;
      let textHTML = e.clipboardData.getData("text/html");
      let text = e.clipboardData.getData("text");
      const isLeafletCopy = hasLeafletClipboardMarkup(textHTML);
      let editorState = useEditorStates.getState().editorStates[entityID];
      if (!editorState) return;
      if (text && betterIsUrl(text) && !isLeafletCopy) {
        let selection = view.state.selection as TextSelection;
        let tr = view.state.tr;
        let { from, to } = selection;
        if (selection.empty) {
          tr.insertText(text, selection.from);
          tr.addMark(
            from,
            from + text.length,
            schema.marks.link.create({ href: text }),
          );
        } else {
          tr.addMark(from, to, schema.marks.link.create({ href: text }));
        }
        let oldState = view.state;
        let newState = view.state.apply(tr);
        undoManager.add({
          undo: () => {
            if (!view?.hasFocus()) view?.focus();
            setEditorState(entityID, {
              editor: oldState,
            });
          },
          redo: () => {
            if (!view?.hasFocus()) view?.focus();
            setEditorState(entityID, {
              editor: newState,
            });
          },
        });
        setEditorState(entityID, {
          editor: newState,
        });
        return true;
      }
      const { listData, parent, position, nextPosition } = propsRef.current;
      const nativeCanvasBlocks =
        isLeafletCopy &&
        (propsRef.current.pageType === "canvas" || isBlockGroup(parent))
          ? parsePasteHTMLToElements(textHTML)
          : [];
      if (nativeCanvasBlocks.length > 0) {
        e.preventDefault();
        const canvas = pageOfParent(parent);
        const anchor = canvas === parent ? entityID : parent;
        void rep
          .query(
            async (tx) =>
              (await scanIndex(tx).eav(canvas, "canvas/block")).find(
                (layer) => layer.data.value === anchor,
              )?.data.position,
          )
          .then((point) =>
            bulkPaste({
              result: buildBlocksFromElements(nativeCanvasBlocks, {
                parent: canvas,
                permission_set: entity_set.set,
                destination: getDestination(canvas, true),
              }),
              rep,
              undoManager,
              entity_set,
              pasteParent: canvas,
              position: null,
              nextPosition: null,
              notifyPaste,
              canvasPosition: point
                ? { x: point.x + 32, y: point.y + 32 }
                : { x: 16, y: 16 },
            }),
          );
        return true;
      }
      // A lone canvas block has no "after it"; if the paste brings blocks, it
      // becomes the first block of a group that takes them.
      const groupEntity = propsRef.current.pageType === "canvas" ? v7() : null;
      let grouped: Promise<void> | undefined;
      const prepareParent = groupEntity
        ? () =>
            (grouped ??= groupCanvasBlock(rep, undoManager, {
              page: parent,
              blockEntity: propsRef.current.entityID,
              groupEntity,
              permission_set: entity_set.set,
            }))
        : undefined;
      const pastePosition = groupEntity
        ? generateKeyBetween(null, null)
        : position;
      const pasteNextPosition = groupEntity ? null : nextPosition;

      const spreadsheetText = e.clipboardData.getData(
        "text/tab-separated-values",
      );
      // The table-only check compares visible text, so it would drop copied
      // blocks that have none, such as polls and paywalls.
      const grid = isLeafletCopy
        ? null
        : parseTableClipboard(
            textHTML,
            spreadsheetText || text,
            !!spreadsheetText,
          );
      const pasteContext = {
        rep,
        undoManager,
        entity_set,
        propsRef,
        pasteParent: groupEntity ?? (listData ? listData.parent : parent),
        position: pastePosition,
        nextPosition: pasteNextPosition,
        prepareParent,
        notifyPaste,
      };
      if (grid) {
        e.preventDefault();
        void bulkPaste({
          ...pasteContext,
          result: buildTableBlock(grid, {
            parent: pasteContext.pasteParent,
            permission_set: entity_set.set,
          }),
        });
        return true;
      }

      let imageFiles = Array.from(e.clipboardData.items)
        .filter((item) => item.kind === "file" && item.type.includes("image"))
        .map((item) => item.getAsFile())
        .filter((file): file is File => !!file);
      let htmlIsOnlyImages =
        !textHTML ||
        parsePasteHTMLToElements(textHTML).every((el) => el.tagName === "IMG");
      if (!isLeafletCopy && imageFiles.length > 1 && htmlIsOnlyImages) {
        const intoEmptyBlock = editorState.editor.doc.textContent.length === 0;
        const entity = intoEmptyBlock ? propsRef.current.entityID : v7();
        (async () => {
          if (!intoEmptyBlock)
            await rep.mutate.createEntity([
              { entityID: entity, permission_set: entity_set.set },
            ]);
          await undoManager.withUndoGroup(async () => {
            if (intoEmptyBlock) {
              await rep.mutate.assertFact({
                entity,
                attribute: "block/type",
                data: { type: "block-type-union", value: "image-gallery" },
              });
              await rep.mutate.retractAttribute({
                entity,
                attribute: "block/text",
              });
            } else {
              await prepareParent?.();
              await rep.mutate.assertFact([
                {
                  entity: groupEntity ?? parent,
                  id: v7(),
                  attribute: "card/block",
                  data: {
                    type: "ordered-reference",
                    value: entity,
                    position: generateKeyBetween(
                      pastePosition,
                      pasteNextPosition,
                    ),
                  },
                },
                {
                  entity,
                  attribute: "block/type",
                  data: { type: "block-type-union", value: "image-gallery" },
                },
              ]);
            }
          });
          if (groupEntity && !intoEmptyBlock)
            focusBlock(
              {
                entityID: propsRef.current.entityID,
                type: propsRef.current.type,
                parent: groupEntity,
              },
              { type: "end" },
            );
          await addGalleryImages(rep, {
            galleryEntity: entity,
            permission_set: entity_set.set,
            files: imageFiles,
          });
        })().catch(() => {});
        e.preventDefault();
        return true;
      }
      // if there is no html, but there is text, convert the text to markdown
      let xml = new DOMParser().parseFromString(textHTML, "text/html");
      if ((!textHTML || !xml.children.length) && text) {
        textHTML = markdownToHtml(text);
      }
      if (textHTML) {
        let children = parsePasteHTMLToElements(textHTML);
        let hasImage = false;
        for (let item of e.clipboardData.items) {
          if (item.type.includes("image")) hasImage = true;
        }
        if (
          isLeafletCopy ||
          !(children.length === 1 && children[0].tagName === "IMG" && hasImage)
        ) {
          resolveCopiedFootnoteRefs(children, (footnoteEntityID) =>
            rep.query(async (tx) => {
              let [text] = await scanIndex(tx).eav(
                footnoteEntityID,
                "block/text",
              );
              return text ? renderFootnoteDefHTML(text.data.value) : null;
            }),
          ).then(() =>
            bulkPaste({
              ...pasteContext,
              result: buildBlocksFromElements(children, {
                parent: pasteContext.pasteParent,
                permission_set: entity_set.set,
                destination: getDestination(pasteContext.pasteParent),
              }),
            }),
          );
        }
      }

      if (isLeafletCopy && textHTML) {
        e.preventDefault();
        e.stopPropagation();
        return true;
      }

      for (let item of e.clipboardData.items) {
        if (item?.type.includes("image")) {
          let file = item.getAsFile();
          if (file) {
            // Decode the image FIRST, then commit the block's structural facts
            // (type / card/block) together with the optimistic block/image fact
            // in a single transaction. Committing them atomically means the block
            // never paints as an image-type block with no image — i.e. no empty
            // "Upload An Image" placeholder flashes before the picture appears.
            // The whole structural commit is one undo group (one Cmd-Z removes
            // the pasted image); finishUpload writes the post-upload fact with
            // ignoreUndo so it doesn't add a stray step on top of the group.
            const intoEmptyBlock =
              editorState.editor.doc.textContent.length === 0;
            const entity = intoEmptyBlock ? propsRef.current.entityID : v7();
            prepareImage(file, rep, {
              attribute: "block/image",
              entityID: entity,
              ignoreUndo: true,
            })
              .then(async ({ imageFact, finishUpload }) => {
                // finally → finishUpload guarantees the concurrency slot is
                // released even if a commit throws.
                try {
                  if (intoEmptyBlock) {
                    await undoManager.withUndoGroup(async () => {
                      await rep.mutate.assertFact([
                        {
                          entity,
                          attribute: "block/type",
                          data: { type: "block-type-union", value: "image" },
                        },
                        imageFact,
                      ]);
                      await rep.mutate.retractAttribute({
                        entity,
                        attribute: "block/text",
                      });
                    });
                  } else {
                    // createEntity first (it renders nothing until referenced),
                    // then commit the card/block reference, type, and image fact
                    // in one transaction so the new block appears with its image.
                    await rep.mutate.createEntity([
                      { entityID: entity, permission_set: entity_set.set },
                    ]);
                    await undoManager.withUndoGroup(async () => {
                      await prepareParent?.();
                      await rep.mutate.assertFact([
                        {
                          entity: groupEntity ?? parent,
                          id: v7(),
                          attribute: "card/block",
                          data: {
                            type: "ordered-reference",
                            value: entity,
                            position: generateKeyBetween(
                              pastePosition,
                              pasteNextPosition,
                            ),
                          },
                        },
                        {
                          entity,
                          attribute: "block/type",
                          data: { type: "block-type-union", value: "image" },
                        },
                        imageFact,
                      ]);
                    });
                    // Grouping remounts the text block's editor, dropping focus.
                    if (groupEntity)
                      focusBlock(
                        {
                          entityID: propsRef.current.entityID,
                          type: propsRef.current.type,
                          parent: groupEntity,
                        },
                        { type: "end" },
                      );
                  }
                } finally {
                  await finishUpload();
                }
              })
              .catch(() => {});
            return true;
          }
          return;
        }
      }
      e.preventDefault();
      e.stopPropagation();
      return true;
    },
    [
      rep,
      entity_set,
      entityID,
      propsRef,
      undoManager,
      getDestination,
      notifyPaste,
    ],
  );
};

export async function bulkPaste({
  result,
  rep,
  undoManager,
  entity_set,
  propsRef,
  pasteParent,
  position,
  nextPosition,
  prepareParent,
  canvasPosition,
  notifyPaste,
}: {
  result: BuildResult;
  rep: Replicache<ReplicacheMutators>;
  undoManager: UndoManager;
  entity_set: { set: string };
  propsRef?: MutableRefObject<BlockProps>;
  pasteParent: string;
  position: string | null;
  nextPosition: string | null;
  // Runs before the first block is committed under pasteParent; a paste the
  // active block absorbs whole never needs it.
  prepareParent?: () => Promise<void>;
  canvasPosition?: { x: number; y: number };
  notifyPaste: ReturnType<typeof usePasteNotice>;
}) {
  notifyPaste(result);
  if (result.tableTooLarge) return;
  if (result.blocks.length === 0) return;

  // Determine if the first built block should reuse the active block.
  const firstBuilt = result.blocks[0];
  const active = propsRef?.current;
  const activeType = active?.type;
  let activeReuse: { content: ProsemirrorNode; type: BlockType } | null = null;
  if (
    firstBuilt &&
    firstBuilt.parent === pasteParent &&
    firstBuilt.parsedContent &&
    (firstBuilt.type === "text" ||
      firstBuilt.type === "heading" ||
      firstBuilt.type === "blockquote") &&
    (activeType === "heading" ||
      activeType === "blockquote" ||
      activeType === firstBuilt.type)
  ) {
    activeReuse = {
      content: firstBuilt.parsedContent,
      type: firstBuilt.type,
    };
  }
  // An empty block turns into a pasted table rather than leaving a blank line
  // above it.
  const adopt =
    !!active &&
    firstBuilt.type === "table" &&
    firstBuilt.parent === pasteParent &&
    !useEditorStates.getState().editorStates[active.entityID]?.editor.doc
      .firstChild?.content.size;

  // When active reuse drops the first built block, fan its non-content facts
  // out to the active block: alignment, text-size, list metadata, and any
  // card/block references that connect to nested children. Nested blocks that
  // pointed at firstBuilt as their parent get re-pointed at the active block.
  let bulkBlocks: BuiltBlock[];
  const reuseFacts: FactInput[] = [];
  if (active && (activeReuse || adopt)) {
    const droppedID = firstBuilt.entityID;
    const activeID = active.entityID;
    bulkBlocks = result.blocks
      .slice(1)
      .map((b) => (b.parent === droppedID ? { ...b, parent: activeID } : b));
    for (const f of firstBuilt.facts) {
      // Only facts on the dropped block itself move to the active block; facts
      // the builder emitted for other entities (footnote content) stay put.
      if (f.entity !== droppedID) {
        reuseFacts.push(f);
        continue;
      }
      if (
        f.attribute === "block/text" ||
        (f.attribute === "block/type" && !adopt)
      )
        continue;
      const remapped: FactInput = { ...f, entity: activeID };
      reuseFacts.push(remapped);
    }
  } else {
    bulkBlocks = result.blocks;
  }
  const topLevel = bulkBlocks.filter((b) => b.parent === pasteParent);
  const positions =
    topLevel.length > 0
      ? generateNKeysBetween(
          position || null,
          nextPosition || null,
          topLevel.length,
        )
      : [];
  const positionByEntity = new Map<string, string>();
  topLevel.forEach((b, i) => positionByEntity.set(b.entityID, positions[i]));
  const canvasStackKeys = canvasPosition
    ? await rep.query(async (tx) => {
        const scan = scanIndex(tx);
        const existing = await scan.eav(pasteParent, "canvas/block");
        const orders = await Promise.all(
          existing.map(
            async (block) =>
              (await scan.eav(block.data.value, "canvas/block/stack-order"))[0]
                ?.data.value,
          ),
        );
        const last =
          orders
            .flatMap((order) => (order ? [order] : []))
            .sort()
            .at(-1) ?? null;
        return generateNKeysBetween(last, null, topLevel.length);
      })
    : [];

  const entities: Array<{ entityID: string; permission_set: string }> & {
    ignoreUndo?: true;
  } = [
    ...bulkBlocks.map((b) => ({
      entityID: b.entityID,
      permission_set: entity_set.set,
    })),
    ...result.extraEntities,
  ];

  const allFacts: FactInput[] & { ignoreUndo?: true } = [];
  for (const b of bulkBlocks) {
    allFacts.push(...b.facts);
    const position = positionByEntity.get(b.entityID);
    if (position !== undefined && canvasPosition) {
      const index = topLevel.indexOf(b);
      const offset = index * 32;
      allFacts.push(
        {
          id: v7(),
          entity: pasteParent,
          attribute: "canvas/block",
          data: {
            type: "spatial-reference",
            value: b.entityID,
            position: {
              x: canvasPosition.x + offset,
              y: canvasPosition.y + offset,
            },
          },
        },
        {
          entity: b.entityID,
          attribute: "canvas/block/stack-order",
          data: { type: "string", value: canvasStackKeys[index] },
        },
      );
    } else if (position !== undefined) {
      allFacts.push({
        id: v7(),
        entity: b.parent,
        attribute: "card/block",
        data: {
          type: "ordered-reference",
          value: b.entityID,
          position,
        },
      });
    }
  }
  const pendingPosts = stageBlueskyPostLinks(allFacts, result.blueskyPosts);
  const pendingPostIDs = new Set(pendingPosts.map((post) => post.entityID));
  for (const block of bulkBlocks)
    if (pendingPostIDs.has(block.entityID)) block.type = "link";
  const enrichPosts = () => {
    if (pendingPosts.length) void hydrateBlueskyPosts(rep, pendingPosts);
  };

  // Apply active-block reuse via the live editor BEFORE committing the bulk
  // payload so the user sees the absorbed content immediately. The Replicache
  // commit follows.
  let activeReuseUndo: {
    oldEditorState: EditorState;
    newEditorState: EditorState;
  } | null = null;
  const activeID = active?.entityID;
  if (activeReuse && activeID) {
    const liveState = useEditorStates.getState().editorStates[activeID];
    if (liveState) {
      const oldEditorState = liveState.editor;
      const tr = liveState.editor.tr;
      const sel = liveState.editor.selection;
      if (!sel.empty) {
        tr.delete(sel.from, sel.to);
      }
      tr.replaceSelectionWith(activeReuse.content);
      const newEditorState = liveState.editor.apply(tr);
      setEditorState(activeID, { editor: newEditorState });
      activeReuseUndo = { oldEditorState, newEditorState };
    }
  }

  const newEntityIDs = entities.map((e) => e.entityID);
  const uploadImages = () => {
    for (const task of result.imageTasks) {
      fetch(task.url)
        .then((res) => res.blob())
        .then((blob) =>
          addImage(new File([blob], "image.png", { type: blob.type }), rep, {
            attribute: task.attribute,
            entityID: task.entityID,
            ignoreUndo: true,
          }),
        )
        .catch(() => {
          // Keep the placeholder if the source image can no longer be fetched.
        });
    }
  };

  // One undo group spans preparing the parent, the live-editor undo and the
  // bulk undo so a single Cmd-Z reverses the whole paste.
  await undoManager.withUndoGroup(async () => {
    if (topLevel.length > 0 && prepareParent) await prepareParent();
    // Single transaction for entity creation; second for all facts. We split
    // these to fit the existing generic mutators — both honor ignoreUndo.
    entities.ignoreUndo = true;
    allFacts.ignoreUndo = true;
    if (entities.length > 0) await rep.mutate.createEntity(entities);
    if (allFacts.length > 0) await rep.mutate.assertFact(allFacts);
    if (reuseFacts.length > 0) await rep.mutate.assertFact(reuseFacts);

    if (activeReuseUndo && activeID) {
      const { oldEditorState, newEditorState } = activeReuseUndo;
      undoManager.add({
        undo: () => {
          const view = useEditorStates.getState().editorStates[activeID]?.view;
          if (view && !view.hasFocus()) view.focus();
          restoreEditorState(activeID, oldEditorState);
        },
        redo: () => {
          const view = useEditorStates.getState().editorStates[activeID]?.view;
          if (view && !view.hasFocus()) view.focus();
          restoreEditorState(activeID, newEditorState);
        },
      });
    }
    if (newEntityIDs.length > 0) {
      const facts = allFacts.slice();
      undoManager.add({
        undo: async () => {
          for (const id of newEntityIDs) {
            await rep.mutate.deleteEntity({ entity: id, ignoreUndo: true });
          }
        },
        redo: async () => {
          const e = entities.slice() as Array<{
            entityID: string;
            permission_set: string;
          }> & { ignoreUndo?: true };
          const f = facts.slice() as FactInput[] & { ignoreUndo?: true };
          e.ignoreUndo = true;
          f.ignoreUndo = true;
          await rep.mutate.createEntity(e);
          await rep.mutate.assertFact(f);
          uploadImages();
          enrichPosts();
        },
      });
    }
  });

  uploadImages();
  enrichPosts();

  // Cursor placement: focus the end of the last bulk-added block, or the
  // active block if it absorbed everything.
  const absorbed = activeReuse ?? (adopt ? firstBuilt : null);
  const last =
    (canvasPosition ? topLevel : bulkBlocks).at(-1) ??
    (active &&
      absorbed && {
        entityID: active.entityID,
        type: absorbed.type,
        parent: active.parent,
      });
  if (!last) return;
  focusBlock(
    { entityID: last.entityID, type: last.type, parent: last.parent },
    last.type === "table" ? { type: "top", left: -Infinity } : { type: "end" },
  );
}
