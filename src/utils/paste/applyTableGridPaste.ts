import * as Y from "yjs";
import { prosemirrorToYXmlFragment, yDocToProsemirror } from "y-prosemirror";
import { fromByteArray, toByteArray } from "base64-js";
import type { Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import type { UndoManager } from "src/undoManager";
import { scanIndex, scanIndexLocal } from "src/replicache/utils";
import type { Attribute } from "src/replicache/attributes";
import {
  loadTableFacts,
  readTable,
  type TableAxisInput,
} from "src/replicache/table";
import type { FactInput } from "src/replicache/mutations";
import { SCHEMA_VERSION, schema } from "components/Blocks/TextBlock/schema";
import {
  markClientStale,
  stampDocSchemaVersion,
  updateSchemaVersion,
} from "components/Blocks/TextBlock/schemaVersion";

const editOrigin = Symbol("table-cell-edit");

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
      const local = scanIndexLocal(
        await loadTableFacts(args.table, (entity) =>
          scan.eav<Attribute>(entity, "" as Attribute),
        ),
      );
      const { rows, columns, cell } = readTable(args.table, local);
      const firstRow = rows.indexOf(args.row);
      const firstColumn = columns.indexOf(args.column);
      if (firstRow < 0 || firstColumn < 0) return [];
      return values.flatMap((rowValues, i) =>
        rowValues.flatMap((value, j) => {
          const id = cell(rows[firstRow + i], columns[firstColumn + j]);
          if (!id) return [];
          const current = local.eav(id, "block/text")[0]?.data.value;
          return [{ cell: id, current, value }];
        }),
      );
    });

    await applyTableCellEdits(rep, undoManager, cells);
  });
}

export async function applyTableCellEdits(
  rep: Replicache<ReplicacheMutators>,
  undoManager: UndoManager,
  cells: readonly { cell: string; current?: string; value: string }[],
) {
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
      trackedOrigins: new Set([editOrigin]),
    });
    doc.transact(
      () => prosemirrorToYXmlFragment(pastedDocument(value), fragment),
      editOrigin,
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
}
