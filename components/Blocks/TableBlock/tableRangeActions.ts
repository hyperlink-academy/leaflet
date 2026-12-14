import { renderToStaticMarkup } from "react-dom/server";
import type { Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import {
  loadTableFacts,
  readTable,
  tableCellHasContent,
} from "src/replicache/table";
import { scanIndex, scanIndexLocal } from "src/replicache/utils";
import type { UndoManager } from "src/undoManager";
import { writeSelectionClipboard } from "src/utils/writeSelectionClipboard";
import { renderTableHTML } from "src/utils/renderTableHTML";
import { applyTableCellEdits } from "src/utils/paste/applyTableGridPaste";
import { flushPendingTextWrites } from "../TextBlock/useCollabText";
import {
  markClientStale,
  updateSchemaVersion,
} from "../TextBlock/schemaVersion";
import { SCHEMA_VERSION } from "../TextBlock/schema";
import { toByteArray } from "base64-js";

export async function runTableRangeAction(
  rep: Replicache<ReplicacheMutators>,
  undoManager: UndoManager,
  action: "copy" | "cut" | "clear",
  tableID: string,
  rows: readonly string[],
  columns: readonly string[],
) {
  // Use one snapshot for the clipboard and cut. In particular, a later edit
  // or selection change while clipboard permission is pending cannot change
  // which Yjs content this cut removes.
  const snapshot = flushPendingTextWrites().then(() =>
    rep.query(async (tx) => {
      const scan = scanIndex(tx);
      const local = scanIndexLocal(
        await loadTableFacts(tableID, (entity) =>
          scan.eav<Attribute>(entity, "" as Attribute),
        ),
      );
      const table = readTable(tableID, local);
      const cells = rows.map((row) =>
        columns.map((column) => {
          const cell = table.cell(row, column);
          if (!cell) return;
          return {
            cell,
            current: local.eav(cell, "block/text")[0]?.data.value,
            comments: local.eav(cell, "block/comment").map((f) => f.data.value),
          };
        }),
      );
      return { table, cells };
    }),
  );

  if (action !== "clear") {
    await writeSelectionClipboard(
      snapshot.then(({ table, cells }) =>
        renderToStaticMarkup(
          renderTableHTML({
            values: cells.map((row) => row.map((cell) => cell?.current)),
            alignments: columns.map(
              (id) => table.alignments[table.columns.indexOf(id)],
            ),
            header: table.header && rows[0] === table.rows[0],
            striped: table.striped,
            borders: table.borders,
          }),
        ),
      ),
      true,
    );
    if (action === "copy") return;
  }

  const { cells } = await snapshot;
  const edits = cells.flatMap((row) =>
    row.flatMap((cell) =>
      cell && (cell.comments.length || tableCellHasContent(cell.current))
        ? [{ ...cell, value: "" }]
        : [],
    ),
  );
  if (
    edits.some(
      ({ current }) =>
        current && updateSchemaVersion(toByteArray(current)) > SCHEMA_VERSION,
    )
  ) {
    markClientStale();
    return;
  }
  await undoManager.withUndoGroup(async () => {
    await applyTableCellEdits(rep, undoManager, edits);
    for (const { cell, comments } of edits)
      for (const commentEntityID of comments)
        await rep.mutate.deleteEditorComment({
          blockID: cell,
          commentEntityID,
        });
  });
}
