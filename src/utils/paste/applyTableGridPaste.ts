import * as Y from "yjs";
import { prosemirrorToYXmlFragment, yDocToProsemirror } from "y-prosemirror";
import { fromByteArray, toByteArray } from "base64-js";
import type { Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import type { UndoManager } from "src/undoManager";
import { scanIndex } from "src/replicache/utils";
import {
  byTablePosition,
  mapTableCells,
  type TableAxisInput,
} from "src/replicache/table";
import type { FactInput } from "src/replicache/mutations";
import { SCHEMA_VERSION, schema } from "components/Blocks/TextBlock/schema";
import {
  markClientStale,
  stampDocSchemaVersion,
  updateSchemaVersion,
} from "components/Blocks/TextBlock/schemaVersion";

const pasteOrigin = Symbol("table-grid-paste");

function pastedDocument(value: string) {
  if (!value)
    return schema.nodes.doc.create(null, schema.nodes.paragraph.create());
  const doc = new Y.Doc();
  Y.applyUpdate(doc, toByteArray(value));
  const node = yDocToProsemirror(schema, doc);
  doc.destroy();
  return node;
}

// A grid paste overwrites cells as ordinary Yjs edits to each cell's existing
// doc rather than swapping in a fresh doc: block/text writes merge on client
// and server, so a fresh doc would sit beside the old text instead of
// replacing it. Each cell's edit is tracked by its own Yjs UndoManager, so
// undo reverts only the paste and keeps anything collaborators typed since.
// The closures hold the docs after any editor unmounts; persisting a stale doc
// is safe because the write merges into the stored state.
export async function applyTableGridPaste(
  rep: Replicache<ReplicacheMutators>,
  undoManager: UndoManager,
  args: {
    table: string;
    permission_set: string;
    row: string;
    column: string;
    values: string[][];
    extraRows: TableAxisInput[];
    extraColumns: TableAxisInput[];
  },
) {
  const { values, ...target } = args;
  const height = values.length;
  const width = values[0]?.length ?? 0;
  if (!width || values.some((row) => row.length !== width)) return;
  await undoManager.withUndoGroup(async () => {
    await rep.mutate.pasteTableGrid({ ...target, height, width });
    const cells = await rep.query(async (tx) => {
      const scan = scanIndex(tx);
      const axis = async (attribute: "table/row" | "table/column") =>
        (await scan.eav(args.table, attribute))
          .toSorted(byTablePosition)
          .map((f) => f.data.value);
      const rows = await axis("table/row");
      const columns = await axis("table/column");
      const firstRow = rows.indexOf(args.row);
      const firstColumn = columns.indexOf(args.column);
      if (firstRow < 0 || firstColumn < 0) return [];
      const found: { cell: string; current?: string; value: string }[] = [];
      for (const [i, rowValues] of values.entries()) {
        const row = rows[firstRow + i];
        if (!row) break;
        const entries = await scan.eav(row, "table/row/cell");
        const cellColumns = new Map<string, string | undefined>();
        for (const entry of entries)
          cellColumns.set(
            entry.data.value,
            (await scan.eav(entry.data.value, "table/cell/column"))[0]?.data
              .value,
          );
        const byColumn = mapTableCells(entries, (cell) =>
          cellColumns.get(cell),
        );
        for (const [j, value] of rowValues.entries()) {
          const cell = byColumn.get(columns[firstColumn + j]);
          if (!cell) continue;
          const [text] = await scan.eav(cell, "block/text");
          found.push({ cell, current: text?.data.value, value });
        }
      }
      return found;
    });

    const edits: { cell: string; doc: Y.Doc; history: Y.UndoManager }[] = [];
    for (const { cell, current, value } of cells) {
      if (!current && !value) continue;
      const update = current ? toByteArray(current) : undefined;
      if (update && updateSchemaVersion(update) > SCHEMA_VERSION) {
        markClientStale();
        continue;
      }
      const doc = new Y.Doc();
      if (update) Y.applyUpdate(doc, update);
      const fragment = doc.getXmlFragment("prosemirror");
      const history = new Y.UndoManager(fragment, {
        trackedOrigins: new Set([pasteOrigin]),
      });
      doc.transact(
        () => prosemirrorToYXmlFragment(pastedDocument(value), fragment),
        pasteOrigin,
      );
      edits.push({ cell, doc, history });
    }
    if (!edits.length) return;

    const persist = () => {
      const facts: FactInput[] & { ignoreUndo?: true } = edits.map(
        ({ cell, doc }) => {
          stampDocSchemaVersion(doc);
          return {
            entity: cell,
            attribute: "block/text",
            data: {
              type: "text",
              value: fromByteArray(Y.encodeStateAsUpdate(doc)),
            },
          };
        },
      );
      facts.ignoreUndo = true;
      return rep.mutate.assertFact(facts);
    };
    await persist();
    undoManager.add({
      undo: async () => {
        for (const { history } of edits) history.undo();
        await persist();
      },
      redo: async () => {
        for (const { history } of edits) history.redo();
        await persist();
      },
    });
  });
}
