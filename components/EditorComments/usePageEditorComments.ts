import {
  BlockStructureMirror,
  blockListAttributes,
} from "src/replicache/blockMirror";
import { getPageReadingOrder } from "src/replicache/getBlocks";
import { useMirrorQuery } from "src/hooks/useMirrorQuery";
import { useEntitySetContext } from "components/EntitySetProvider";
import { readTable } from "src/replicache/table";
import { byPosition } from "src/replicache/utils";

export type EditorCommentInfo = {
  commentEntityID: string;
  blockID: string;
  cellLabel?: string;
};

type PageEditorComments = {
  pageID: string;
  comments: EditorCommentInfo[];
};

// Everything that changes which comments a page has or their order: block
// order (the block-list attributes and canvas positions) and the comments
// themselves.
const relevantAttributes = [
  ...blockListAttributes,
  "canvas/block",
  "block/comment",
  "table/row",
  "table/column",
  "table/row/cell",
  "table/cell/column",
];

function computeComments(
  mirror: BlockStructureMirror,
  pageID: string,
): PageEditorComments {
  // getPageReadingOrder flattens nested list items into document order, so
  // comments on nested list items are found along with everything else.
  let sorted = getPageReadingOrder(mirror, pageID);

  let comments: EditorCommentInfo[] = [];
  function addComments(blockID: string, cellLabel?: string) {
    let sortedComments = mirror
      .eav(blockID, "block/comment")
      .toSorted(byPosition);
    for (let c of sortedComments) {
      comments.push({
        commentEntityID: c.data.value,
        blockID,
        ...(cellLabel && { cellLabel }),
      });
    }
  }
  for (const block of sorted) {
    addComments(block.entityID);
    if (block.type !== "table") continue;
    const table = readTable(block.entityID, mirror);
    for (const [rowIndex, row] of table.rows.entries()) {
      for (const [columnIndex, column] of table.columns.entries()) {
        const cell = table.cell(row, column);
        if (cell)
          addComments(cell, `Row ${rowIndex + 1}, column ${columnIndex + 1}`);
      }
    }
  }

  return { pageID, comments };
}

export function usePageEditorComments(pageID: string): PageEditorComments {
  let { permissions } = useEntitySetContext();
  let data = useMirrorQuery(
    relevantAttributes,
    (mirror) => computeComments(mirror, pageID),
    [pageID],
  );

  // Read-only viewers don't see comments at all, so hand downstream consumers
  // (side column, sheet, popover) an empty set
  if (!permissions.write || !data) return { pageID, comments: [] };
  return data;
}
