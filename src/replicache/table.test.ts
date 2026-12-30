import { describe, expect, test, vi } from "vitest";
import { v7 } from "uuid";
import { mutations, type MutationContext } from "./mutations";
import { tableCellID } from "./table";
import { byPosition } from "./utils";
import type { Fact } from ".";
import type { Attribute } from "./attributes";
import { createYjsText } from "src/utils/createYjsText";
import {
  Replicache,
  TEST_LICENSE_KEY,
  type WriteTransaction,
} from "replicache";
import { clientMutationContext } from "./clientMutationContext";
import { scanIndex } from "./utils";
import { createUndoManager } from "src/undoManager";
import type { ReplicacheMutators } from ".";
import * as Y from "yjs";
import { fromByteArray, toByteArray } from "base64-js";
import { applyTableGridPaste } from "src/utils/paste/applyTableGridPaste";
import { runTableRangeAction } from "components/Blocks/TableBlock/tableRangeActions";
import { yjsUpdateToPlaintext } from "src/utils/yjsFragmentToString";

vi.mock("components/Blocks/TextBlock/useCollabText", () => ({
  flushPendingTextWrites: async () => {},
}));

function appendText(value: string, suffix: string) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, toByteArray(value));
  const [paragraph] = doc
    .getXmlFragment("prosemirror")
    .toArray() as Y.XmlElement[];
  const [text] = paragraph.toArray() as Y.XmlText[];
  text.insert(text.length, suffix);
  const update = fromByteArray(Y.encodeStateAsUpdate(doc));
  doc.destroy();
  return update;
}

const axis = () => ({ entityID: v7(), factID: v7() });

function commentedText(commentID: string) {
  const doc = new Y.Doc();
  const paragraph = new Y.XmlElement("paragraph");
  const text = new Y.XmlText();
  text.insert(0, "one", { comment: { commentID }, strong: {} });
  paragraph.insert(0, [text]);
  doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
  const value = fromByteArray(Y.encodeStateAsUpdate(doc));
  doc.destroy();
  return value;
}

function observeText(...values: string[]) {
  const doc = new Y.Doc();
  for (const value of values) Y.applyUpdate(doc, toByteArray(value));
  const [paragraph] = doc
    .getXmlFragment("prosemirror")
    .toArray() as Y.XmlElement[];
  const [text] = paragraph.toArray() as Y.XmlText[];
  const delta = text.toDelta();
  doc.destroy();
  return delta;
}

const cellText = (cell: string, value: string) => ({
  ignoreUndo: true as const,
  entity: cell,
  attribute: "block/text" as const,
  data: { type: "text" as const, value },
});

function testReplicache() {
  const undoManager = createUndoManager();
  let rep: Replicache<ReplicacheMutators>;
  const permissionSet = v7();
  const mutators = Object.fromEntries(
    Object.entries(mutations).map(([name, mutate]) => [
      name,
      (tx: WriteTransaction, args: any) =>
        mutate(
          args,
          clientMutationContext(tx, {
            permission_token_id: "table-test",
            rootEntity: "table-test",
            sessionDid: null,
            undoManager,
            rep,
            ignoreUndo: args.ignoreUndo || tx.reason !== "initial",
            defaultEntitySet: permissionSet,
          }),
        ),
    ]),
  ) as ReplicacheMutators;
  rep = new Replicache({
    name: "table-undo-" + v7(),
    kvStore: "mem",
    licenseKey: TEST_LICENSE_KEY,
    mutators,
    pullInterval: null,
    indexes: {
      eav: { jsonPointer: "/indexes/eav", allowEmpty: true },
      vae: { jsonPointer: "/indexes/vae", allowEmpty: true },
    },
  });
  return { rep, undoManager, permissionSet };
}

async function singleCellTable(
  rep: Replicache<ReplicacheMutators>,
  permissionSet: string,
  value: string,
) {
  const table = v7();
  const row = axis();
  const column = axis();
  await rep.mutate.createTable({
    table,
    parent: v7(),
    permission_set: permissionSet,
    tableFactID: v7(),
    position: "a0",
    rows: [row],
    columns: [column],
    values: [[value]],
  });
  const cell = tableCellID(row.entityID, column.entityID);
  const text = () =>
    rep.query(async (tx) => {
      const [fact] = await scanIndex(tx).eav(cell, "block/text");
      return fact?.data.value;
    });
  return { table, row, column, cell, text };
}

function fixture() {
  const stored = new Map<string, Fact<Attribute>>();
  const entities = new Set<string>();
  const get = <A extends Attribute>(entity: string, attribute: A) =>
    Array.from(stored.values()).filter(
      (f) => f.entity === entity && f.attribute === attribute,
    ) as Fact<A>[];
  const ctx: MutationContext = {
    permission_token_id: "",
    rootEntity: "",
    sessionDid: null,
    async createEntity({ entityID }) {
      entities.add(entityID);
      return true;
    },
    scanIndex: {
      eav: async (entity, attribute) => get(entity, attribute) as never,
    },
    async assertFact(f) {
      const id = f.id ?? get(f.entity, f.attribute)[0]?.id ?? v7();
      stored.set(id, { ...f, id } as Fact<Attribute>);
    },
    async retractFact(id) {
      stored.delete(id);
    },
    async deleteEntity(entity) {
      entities.delete(entity);
      for (const [id, fact] of stored) {
        if (
          fact.entity === entity ||
          (fact.data.type.endsWith("reference") &&
            "value" in fact.data &&
            fact.data.value === entity)
        )
          stored.delete(id);
      }
    },
    async runOnServer() {},
    async runOnClient() {},
  };
  return { ctx, get, stored, entities };
}

describe("table mutations", () => {
  test("undo and redo a grid overwrite and expansion in a single Replicache step", async () => {
    const { rep, undoManager, permissionSet } = testReplicache();
    try {
      const table = v7();
      const row = axis();
      const column = axis();
      const cell = tableCellID(row.entityID, column.entityID);
      const commentEntityID = v7();
      const replyEntityID = v7();
      const original = commentedText(commentEntityID);
      const replacement = createYjsText("two");
      await rep.mutate.createTable({
        table,
        parent: v7(),
        permission_set: permissionSet,
        tableFactID: v7(),
        position: "a0",
        rows: [row],
        columns: [column],
        values: [[original]],
      });
      await rep.mutate.createEditorComment({
        commentEntityID,
        blockID: cell,
        permission_set: permissionSet,
        commentFactID: v7(),
        position: "a0",
        authorDid: "did:plc:author",
        createdAt: "2026-12-01T00:00:00Z",
        anchorStart: 1,
        anchorEnd: 4,
        content: createYjsText("Private"),
      });
      await rep.mutate.createEditorCommentReply({
        commentEntityID,
        replyEntityID,
        permission_set: permissionSet,
        replyFactID: v7(),
        position: "a0",
        authorDid: "did:plc:reply-author",
        createdAt: "2026-12-01T00:00:00Z",
        content: createYjsText("Private reply"),
      });
      const snapshot = () =>
        rep.query(async (tx) => {
          const scan = scanIndex(tx);
          return {
            columns: (await scan.eav(table, "table/column")).length,
            value: observeText(
              (await scan.eav(cell, "block/text"))[0].data.value,
            ),
            comments: (await scan.eav(cell, "block/comment")).length,
            thread: (await scan.eav(commentEntityID, "block/text")).length,
            reply: (await scan.eav(replyEntityID, "block/text")).length,
          };
        });
      await applyTableGridPaste(rep, undoManager, {
        table,
        permission_set: permissionSet,
        row: row.entityID,
        column: column.entityID,
        values: [[replacement, ""]],
        extraRows: [],
        extraColumns: [axis()],
      });
      expect(await snapshot()).toEqual({
        columns: 2,
        value: observeText(replacement),
        comments: 0,
        thread: 0,
        reply: 0,
      });
      await undoManager.undo();
      expect(await snapshot()).toEqual({
        columns: 1,
        value: observeText(original),
        comments: 1,
        thread: 1,
        reply: 1,
      });
      await undoManager.redo();
      expect(await snapshot()).toEqual({
        columns: 2,
        value: observeText(replacement),
        comments: 0,
        thread: 0,
        reply: 0,
      });
    } finally {
      await rep.close();
    }
  });
  test("clears only the selected table cells and restores their formatting and comment in one undo", async () => {
    const { rep, undoManager, permissionSet } = testReplicache();
    try {
      const table = v7();
      const rows = [axis(), axis()];
      const columns = [axis(), axis()];
      const commentEntityID = v7();
      const original = commentedText(commentEntityID);
      const ids = rows.map((row) =>
        columns.map((column) => tableCellID(row.entityID, column.entityID)),
      );
      await rep.mutate.createTable({
        table,
        parent: v7(),
        permission_set: permissionSet,
        tableFactID: v7(),
        position: "a0",
        rows,
        columns,
        values: [
          [createYjsText("keep"), original],
          [createYjsText("also keep"), createYjsText("remove")],
        ],
      });
      await rep.mutate.createEditorComment({
        commentEntityID,
        blockID: ids[0][1],
        permission_set: permissionSet,
        commentFactID: v7(),
        position: "a0",
        authorDid: "did:plc:author",
        createdAt: "2026-12-01T00:00:00Z",
        anchorStart: 1,
        anchorEnd: 4,
        content: createYjsText("Private"),
      });
      const snapshot = () =>
        rep.query(async (tx) => {
          const scan = scanIndex(tx);
          return {
            rows: (await scan.eav(table, "table/row")).length,
            columns: (await scan.eav(table, "table/column")).length,
            values: await Promise.all(
              ids
                .flat()
                .map(async (id) =>
                  yjsUpdateToPlaintext(
                    (await scan.eav(id, "block/text"))[0].data.value,
                  ),
                ),
            ),
            format: (await scan.eav(ids[0][1], "block/text"))[0].data.value,
            comments: (await scan.eav(ids[0][1], "block/comment")).map(
              (fact) => fact.data.value,
            ),
          };
        });
      await runTableRangeAction(
        rep,
        undoManager,
        "clear",
        table,
        rows.map((row) => row.entityID),
        [columns[1].entityID],
      );
      expect(await snapshot()).toMatchObject({
        rows: 2,
        columns: 2,
        values: ["keep", "", "also keep", ""],
        comments: [],
      });
      await undoManager.undo();
      const restored = await snapshot();
      expect(restored.values).toEqual(["keep", "one", "also keep", "remove"]);
      expect(restored.comments).toEqual([commentEntityID]);
      expect(observeText(restored.format)).toEqual(observeText(original));
      await undoManager.redo();
      expect(await snapshot()).toMatchObject({
        rows: 2,
        columns: 2,
        values: ["keep", "", "also keep", ""],
        comments: [],
      });
    } finally {
      await rep.close();
    }
  });
  test("undoing a paste keeps a collaborator's later edit to the pasted text", async () => {
    const { rep, undoManager, permissionSet } = testReplicache();
    try {
      const { table, row, column, cell, text } = await singleCellTable(
        rep,
        permissionSet,
        createYjsText("before"),
      );
      await applyTableGridPaste(rep, undoManager, {
        table,
        permission_set: permissionSet,
        row: row.entityID,
        column: column.entityID,
        values: [[createYjsText("pasted")]],
        extraRows: [],
        extraColumns: [],
      });
      expect(yjsUpdateToPlaintext((await text())!)).toBe("pasted");
      await rep.mutate.assertFact(
        cellText(cell, appendText((await text())!, " later")),
      );
      await undoManager.undo();
      expect(yjsUpdateToPlaintext((await text())!)).toBe("before later");
      await undoManager.redo();
      expect(yjsUpdateToPlaintext((await text())!)).toBe("pasted later");
    } finally {
      await rep.close();
    }
  });
  test("a stale writer can't bring back text a paste overwrote", async () => {
    const { rep, undoManager, permissionSet } = testReplicache();
    try {
      const before = createYjsText("before");
      const { table, row, column, cell, text } = await singleCellTable(
        rep,
        permissionSet,
        before,
      );
      await applyTableGridPaste(rep, undoManager, {
        table,
        permission_set: permissionSet,
        row: row.entityID,
        column: column.entityID,
        values: [[createYjsText("pasted")]],
        extraRows: [],
        extraColumns: [],
      });
      // A peer whose doc predates the paste flushes its full state.
      await rep.mutate.assertFact(cellText(cell, appendText(before, "!")));
      // The peer's concurrent insert survives; the text it was typing into doesn't.
      const merged = yjsUpdateToPlaintext((await text())!);
      expect(merged).not.toContain("before");
      expect(merged.replace("!", "")).toBe("pasted");
    } finally {
      await rep.close();
    }
  });
  test("cell comments follow a move and axis copies strip anchors without duplicating Yjs text", async () => {
    const { ctx, get } = fixture();
    const table = v7();
    const target = { table, permission_set: v7() };
    const row = axis();
    const column = axis();
    const other = axis();
    const firstCopy = axis();
    const secondCopy = axis();
    const cell = tableCellID(row.entityID, column.entityID);
    const commentEntityID = v7();
    await mutations.createTable(
      {
        ...target,
        parent: v7(),
        tableFactID: v7(),
        position: "a0",
        rows: [row],
        columns: [column, other],
        values: [[commentedText(commentEntityID), ""]],
      },
      ctx,
    );
    await mutations.createEditorComment(
      {
        commentEntityID,
        blockID: cell,
        permission_set: target.permission_set,
        commentFactID: v7(),
        position: "a0",
        authorDid: "did:plc:author",
        createdAt: "2026-12-01T00:00:00Z",
        anchorStart: 1,
        anchorEnd: 4,
        content: createYjsText("Private"),
      },
      ctx,
    );
    await mutations.editTableAxis(
      {
        ...target,
        axis: "column",
        change: {
          type: "move",
          entity: column.entityID,
          target: other.entityID,
        },
      },
      ctx,
    );
    expect(get(cell, "block/comment")[0].data.value).toBe(commentEntityID);
    const copies = [];
    for (const item of [firstCopy, secondCopy]) {
      await mutations.editTableAxis(
        {
          ...target,
          axis: "column",
          change: { type: "add", item, duplicate: column.entityID },
        },
        ctx,
      );
      const duplicateCell = tableCellID(row.entityID, item.entityID);
      expect(get(duplicateCell, "block/comment")).toHaveLength(0);
      copies.push(get(duplicateCell, "block/text")[0].data.value);
    }
    expect(observeText(...copies)).toEqual([
      { insert: "one", attributes: { strong: {} } },
    ]);
    const copiedRow = axis();
    await mutations.editTableAxis(
      {
        ...target,
        axis: "row",
        change: { type: "add", item: copiedRow, duplicate: row.entityID },
      },
      ctx,
    );
    const rowCopyCell = tableCellID(copiedRow.entityID, column.entityID);
    expect(get(rowCopyCell, "block/comment")).toHaveLength(0);
    expect(observeText(get(rowCopyCell, "block/text")[0].data.value)).toEqual([
      { insert: "one", attributes: { strong: {} } },
    ]);
    await mutations.editTableAxis(
      {
        ...target,
        axis: "column",
        change: { type: "delete", entity: column.entityID },
      },
      ctx,
    );
    expect(get(cell, "block/comment")).toHaveLength(0);
    expect(get(commentEntityID, "comment/author")).toHaveLength(0);
  });
  test("reorders columns without moving text, pins the header and cascades deletes", async () => {
    const { ctx, get, entities } = fixture();
    const table = v7();
    const parent = v7();
    const target = { table, permission_set: v7() };
    const rows = [axis(), axis(), axis()];
    const columns = [axis(), axis()];
    await mutations.createTable(
      { ...target, parent, tableFactID: v7(), position: "a0", rows, columns },
      ctx,
    );
    const first = tableCellID(rows[0].entityID, columns[0].entityID);
    const content = createYjsText("first");
    await mutations.assertFact(cellText(first, content), ctx);
    await mutations.editTableAxis(
      {
        ...target,
        axis: "column",
        change: {
          type: "move",
          entity: columns[0].entityID,
          target: columns[1].entityID,
        },
      },
      ctx,
    );
    expect(
      get(table, "table/column")
        .sort(byPosition)
        .map((f) => f.data.value),
    ).toEqual(columns.map((c) => c.entityID).reverse());
    expect(get(first, "block/text")[0].data.value).toBe(content);
    await mutations.editTableAxis(
      {
        ...target,
        axis: "row",
        change: {
          type: "move",
          entity: rows[1].entityID,
          target: rows[0].entityID,
        },
      },
      ctx,
    );
    expect(get(table, "table/row").sort(byPosition)[0].data.value).toBe(
      rows[0].entityID,
    );
    await mutations.editTableAxis(
      {
        ...target,
        axis: "column",
        change: { type: "delete", entity: columns[0].entityID },
      },
      ctx,
    );
    expect(entities.has(first)).toBe(false);
    expect(get(rows[0].entityID, "table/row/cell")).toHaveLength(1);
    await mutations.removeBlock({ blockEntity: table, parent }, ctx);
    expect(entities.size).toBe(0);
    expect(get(parent, "card/block")).toHaveLength(0);
  });

  test("keyboard row deletion is undoable and protects nonempty rows and the last row", async () => {
    const { rep, undoManager, permissionSet } = testReplicache();
    const target = { table: v7(), permission_set: permissionSet };
    const empty = axis();
    const filled = axis();
    const columns = [axis(), axis()];
    const rowIDs = () =>
      rep.query(async (tx) =>
        (await scanIndex(tx).eav(target.table, "table/row")).map(
          (fact) => fact.data.value,
        ),
      );
    const remove = (row: typeof empty) =>
      undoManager.withUndoGroup(() =>
        rep.mutate.editTableAxis({
          ...target,
          axis: "row",
          change: { type: "delete", entity: row.entityID, onlyIfEmpty: true },
        }),
      );

    try {
      await rep.mutate.createTable({
        ...target,
        parent: v7(),
        tableFactID: v7(),
        position: "a0",
        rows: [empty, filled],
        columns,
        values: [
          [createYjsText(""), ""],
          ["", createYjsText("Keep me")],
        ],
      });
      await remove(filled);
      expect(await rowIDs()).toHaveLength(2);
      await remove(empty);
      expect(await rowIDs()).toEqual([filled.entityID]);
      await undoManager.undo();
      expect(await rowIDs()).toHaveLength(2);
      await undoManager.redo();
      expect(await rowIDs()).toEqual([filled.entityID]);

      const cell = tableCellID(filled.entityID, columns[1].entityID);
      await rep.mutate.retractAttribute({
        entity: cell,
        attribute: "block/text",
        ignoreUndo: true,
      });
      await remove(filled);
      expect(await rowIDs()).toEqual([filled.entityID]);
    } finally {
      await rep.close();
    }
  });

  test("expands on paste, repairs a missing intersection, and enforces a minimum", async () => {
    const { ctx, get } = fixture();
    const table = v7();
    const target = { table, permission_set: v7() };
    const row = axis();
    const column = axis();
    await mutations.createTable(
      {
        ...target,
        parent: v7(),
        tableFactID: v7(),
        position: "a0",
        rows: [row],
        columns: [column],
      },
      ctx,
    );
    await mutations.editTableAxis(
      {
        ...target,
        axis: "row",
        change: { type: "delete", entity: row.entityID },
      },
      ctx,
    );
    expect(get(table, "table/row")).toHaveLength(1);
    const cell = tableCellID(row.entityID, column.entityID);
    await ctx.deleteEntity(cell);
    await mutations.pasteTableGrid(
      {
        ...target,
        row: row.entityID,
        column: column.entityID,
        height: 2,
        width: 2,
        extraRows: [axis()],
        extraColumns: [axis()],
      },
      ctx,
    );
    expect(get(table, "table/row")).toHaveLength(2);
    expect(get(table, "table/column")).toHaveLength(2);
    expect(get(cell, "table/cell/column")).toHaveLength(1);
  });
});
