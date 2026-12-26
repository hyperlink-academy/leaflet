import { Replicache } from "replicache";
import { ReplicacheMutators } from "src/replicache";
import { useUIState } from "src/useUIState";
import { scanIndex } from "src/replicache/utils";
import { getPageBlocks } from "src/replicache/getBlocks";
import { focusBlock } from "src/utils/focusBlock";
import { UndoManager } from "src/undoManager";
import { pageOfParent } from "src/utils/blockGroups";
import { removeBlocksAndClosePages } from "./removeBlocksAndClosePages";
import { flushPendingTextWrites } from "components/Blocks/TextBlock/useCollabText";

export async function deleteBlock(
  entities: string[],
  rep: Replicache<ReplicacheMutators>,
  undoManager?: UndoManager,
) {
  await flushPendingTextWrites();
  //  the next and previous blocks in the block list
  // if the focused thing is a page and not a block, return
  let focusedBlock = useUIState.getState().focusedEntity;
  let parent =
    focusedBlock?.entityType === "page"
      ? focusedBlock.entityID
      : focusedBlock?.parent;

  if (parent) {
    let parentType = await rep?.query((tx) =>
      scanIndex(tx).eav(parent, "page/type"),
    );
    // if the page is a canvas, focus the page
    if (parentType[0]?.data.value === "canvas") {
      useUIState.getState().setFocusedBlock({
        entityType: "page",
        entityID: parent,
      });
      useUIState.getState().setSelectedBlocks([]);
    } else {
      // if the page is a doc, focus the previous block (or if there isn't a prev block, focus the next block)
      let siblings = getPageBlocks(rep, parent);

      let selectedBlocks = useUIState.getState().selectedBlocks;
      let firstSelected = selectedBlocks[0];
      let lastSelected = selectedBlocks[entities.length - 1];

      let prevBlock =
        siblings?.[
          siblings.findIndex((s) => s.entityID === firstSelected?.entityID) - 1
        ];
      let prevBlockType = await rep?.query((tx) =>
        scanIndex(tx).eav(prevBlock?.entityID, "block/type"),
      );

      let nextBlock =
        siblings?.[
          siblings.findIndex((s) => s.entityID === lastSelected?.entityID) + 1
        ];
      let nextBlockType = await rep?.query((tx) =>
        scanIndex(tx).eav(nextBlock?.entityID, "block/type"),
      );

      if (prevBlock) {
        useUIState.getState().setSelectedBlock({
          entityID: prevBlock.entityID,
          parent: prevBlock.parent,
        });

        focusBlock(
          {
            entityID: prevBlock.entityID,
            type: prevBlockType?.[0].data.value,
            parent: prevBlock.parent,
          },
          { type: "end" },
        );
      } else if (nextBlock) {
        useUIState.getState().setSelectedBlock({
          entityID: nextBlock.entityID,
          parent: nextBlock.parent,
        });

        focusBlock(
          {
            entityID: nextBlock.entityID,
            type: nextBlockType?.[0]?.data.value,
            parent: nextBlock.parent,
          },
          { type: "start" },
        );
      } else {
        useUIState.getState().setFocusedBlock({
          entityType: "page",
          entityID: pageOfParent(parent),
        });
        useUIState.getState().setSelectedBlocks([]);
      }
    }
  }

  const run = () =>
    removeBlocksAndClosePages(
      rep,
      entities.map((blockEntity) => ({ blockEntity, parent })),
    );
  if (undoManager) await undoManager.withUndoGroup(run);
  else await run();
}
