import {
  BlockStructureMirror,
  blockListAttributes,
} from "src/replicache/blockMirror";
import { getPageReadingOrder } from "src/replicache/getBlocks";
import { useMirrorQuery } from "src/hooks/useMirrorQuery";
import { useEntitySetContext } from "components/EntitySetProvider";
import { byTablePosition, mapTableCells } from "src/replicache/table";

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
      .toSorted(byTablePosition);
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
    const rows = mirror
      .eav(block.entityID, "table/row")
      .toSorted(byTablePosition);
    const columns = mirror
      .eav(block.entityID, "table/column")
      .toSorted(byTablePosition);
    for (const [rowIndex, row] of rows.entries()) {
      const cells = mapTableCells(
        mirror.eav(row.data.value, "table/row/cell"),
        (cell) => mirror.eav(cell, "table/cell/column")[0]?.data.value,
      );
      for (const [columnIndex, column] of columns.entries()) {
        const cell = cells.get(column.data.value);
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
