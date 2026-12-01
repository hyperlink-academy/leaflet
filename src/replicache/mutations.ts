import { DeepReadonly, Replicache, WriteTransaction } from "replicache";
import type { Fact, ReplicacheMutators } from ".";
import type { Attribute, Attributes, FilterAttributes } from "./attributes";
import { SupabaseClient } from "@supabase/supabase-js";
import { Database } from "supabase/database.types";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { canvasStackingOrder } from "src/utils/canvasBlockOrder";
import { v5 } from "uuid";
import { localImages } from "src/utils/addImage";
import { clearImageUploadStatus } from "src/utils/imageUploadStatus";
import { enqueueBlobCleanup } from "src/utils/blobCleanup";
import { useUIState } from "src/useUIState";
import { copyTableCellText } from "src/utils/tableCellCommentText";
import {
  buildTableGraph,
  tableCellFacts,
  tableCellID,
  tableTextFactID,
  validTableSize,
  type TableGraphInput,
  type TableAxisInput,
} from "./table";
import {
  isPageLinkDisplay,
  type PageLinkDisplay,
} from "src/utils/pageLinkDisplay";

// Siblings can share a position (concurrent inserts into one gap generate the
// same key), and a comparator that never returns 0 then orders them by input
// order — the client's index order and the server's row order differ, so a
// move could pick different neighbours on each side. Break ties by id.
export const byPosition = (
  a: { id: string; data: { position: string } },
  b: { id: string; data: { position: string } },
) =>
  a.data.position === b.data.position
    ? a.id > b.id
      ? 1
      : -1
    : a.data.position > b.data.position
      ? 1
      : -1;

export type MutationContext = {
  permission_token_id: string;
  rootEntity: string;
  sessionDid: string | null;
  createEntity: (args: {
    entityID: string;
    permission_set: string;
  }) => Promise<boolean>;
  scanIndex: {
    eav: <A extends Attribute>(
      entity: string,
      attribute: A,
    ) => Promise<DeepReadonly<Fact<A>[]>>;
  };
  deleteEntity: (entity: string) => Promise<void>;
  prefetch?: (entityIDs: string[], factIDs?: string[]) => Promise<void>;
  assertFact: <A extends Attribute>(f: AssertFactInput<A>) => Promise<void>;
  retractFact: (id: string) => Promise<void>;
  runOnServer(
    cb: (ctx: { supabase: SupabaseClient<Database> }) => Promise<void>,
  ): Promise<void>;
  runOnClient(
    cb: (ctx: {
      supabase: SupabaseClient<Database>;
      tx: WriteTransaction;
    }) => Promise<void>,
  ): Promise<void>;
};

type Mutation<T> = (
  args: T & { ignoreUndo?: true },
  ctx: MutationContext,
) => Promise<void>;

export async function canvasLayers(
  ctx: Pick<MutationContext, "scanIndex">,
  page: string,
) {
  let blocks = await ctx.scanIndex.eav(page, "canvas/block");
  // Read one at a time: on the server these reads share a single database
  // transaction, which can only have one query in flight.
  let layers = [];
  for (let fact of blocks) {
    let [stackOrder] = await ctx.scanIndex.eav(
      fact.data.value,
      "canvas/block/stack-order",
    );
    layers.push({
      entityID: fact.data.value,
      ...fact.data.position,
      stackOrder: stackOrder?.data.value ?? null,
    });
  }
  return layers.sort(canvasStackingOrder);
}

const addCanvasBlock: Mutation<{
  parent: string;
  permission_set: string;
  factID: string;
  type: Fact<"block/type">["data"]["value"];
  newEntityID: string;
  position: { x: number; y: number };
  width?: number;
}> = async (args, ctx) => {
  await ctx.createEntity({
    entityID: args.newEntityID,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    entity: args.parent,
    id: args.factID,
    data: {
      type: "spatial-reference",
      value: args.newEntityID,
      position: args.position,
    },
    attribute: "canvas/block",
  });
  await ctx.assertFact({
    entity: args.newEntityID,
    data: { type: "block-type-union", value: args.type },
    attribute: "block/type",
  });
  if (args.width !== undefined)
    await ctx.assertFact({
      entity: args.newEntityID,
      attribute: "canvas/block/width",
      data: { type: "number", value: args.width },
    });
  let top = (await canvasLayers(ctx, args.parent)).at(-1)?.stackOrder ?? null;
  await ctx.assertFact({
    entity: args.newEntityID,
    attribute: "canvas/block/stack-order",
    data: { type: "string", value: generateKeyBetween(top, null) },
  });
};

// The group takes over the block's spot, size and layer on the canvas.
const groupCanvasBlock: Mutation<{
  page: string;
  blockEntity: string;
  groupEntity: string;
  childFactID: string;
  permission_set: string;
}> = async (args, ctx) => {
  let canvasFact = (await ctx.scanIndex.eav(args.page, "canvas/block")).find(
    (f) => f.data.value === args.blockEntity,
  );
  if (!canvasFact) return;
  await ctx.createEntity({
    entityID: args.groupEntity,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    entity: args.groupEntity,
    attribute: "block/type",
    data: { type: "block-type-union", value: "group" },
  });
  for (let attribute of [
    "canvas/block/width",
    "canvas/block/rotation",
    "canvas/block/stack-order",
  ] as const) {
    let [fact] = await ctx.scanIndex.eav(args.blockEntity, attribute);
    if (fact)
      await ctx.assertFact({
        entity: args.groupEntity,
        attribute,
        data: fact.data,
      });
  }
  await ctx.assertFact({
    id: args.childFactID,
    entity: args.groupEntity,
    attribute: "card/block",
    data: {
      type: "ordered-reference",
      value: args.blockEntity,
      position: generateKeyBetween(null, null),
    },
  });
  await ctx.assertFact({
    id: canvasFact.id,
    entity: args.page,
    attribute: "canvas/block",
    data: { ...canvasFact.data, value: args.groupEntity },
  });
};

const ungroupCanvasBlock: Mutation<{
  page: string;
  blockEntity: string;
  groupEntity: string;
}> = async (args, ctx) => {
  let canvasFact = (await ctx.scanIndex.eav(args.page, "canvas/block")).find(
    (f) => f.data.value === args.groupEntity,
  );
  if (!canvasFact) return;
  // A collaborator may have added blocks to the group since it was made;
  // deleting it would orphan them.
  let children = await ctx.scanIndex.eav(args.groupEntity, "card/block");
  if (children.length !== 1 || children[0].data.value !== args.blockEntity)
    return;
  await ctx.assertFact({
    id: canvasFact.id,
    entity: args.page,
    attribute: "canvas/block",
    data: { ...canvasFact.data, value: args.blockEntity },
  });
  await ctx.deleteEntity(args.groupEntity);
};

const moveCanvasBlockLayer: Mutation<{
  parent: string;
  entityID: string;
  action: "forward" | "backward" | "front" | "back";
}> = async (args, ctx) => {
  let layers = await canvasLayers(ctx, args.parent);
  let index = layers.findIndex((l) => l.entityID === args.entityID);
  if (index === -1) return;
  let up = args.action === "forward" || args.action === "front";
  if (up ? index === layers.length - 1 : index === 0) return;

  // A fractional index can't go below an unlayered block, so freeze their
  // current paint order into explicit indexes first.
  let unlayered = layers.filter((l) => l.stackOrder === null).length;
  let keys = generateNKeysBetween(
    null,
    layers[unlayered]?.stackOrder || null,
    unlayered,
  );
  for (let i = 0; i < unlayered; i++) {
    layers[i].stackOrder = keys[i];
    await ctx.assertFact({
      entity: layers[i].entityID,
      attribute: "canvas/block/stack-order",
      data: { type: "string", value: keys[i] },
    });
  }

  let order = layers.map((l) => l.stackOrder as string);
  let value =
    args.action === "forward"
      ? generateKeyBetween(order[index + 1], order[index + 2] || null)
      : args.action === "backward"
        ? generateKeyBetween(order[index - 2] || null, order[index - 1])
        : args.action === "front"
          ? generateKeyBetween(order[order.length - 1], null)
          : generateKeyBetween(null, order[0]);
  await ctx.assertFact({
    entity: args.entityID,
    attribute: "canvas/block/stack-order",
    data: { type: "string", value },
  });
};

const addBlock: Mutation<{
  parent: string;
  permission_set: string;
  factID: string;
  type: Fact<"block/type">["data"]["value"];
  newEntityID: string;
  position: string;
  // Set in the same mutation as the type so the block is never briefly a
  // non-list block — otherwise a racing Enter sees no list data and inserts a
  // plain paragraph, breaking the list.
  list?: {
    listStyle?: Fact<"block/list-style">["data"]["value"];
    checklist?: boolean;
  };
}> = async (args, ctx) => {
  await ctx.createEntity({
    entityID: args.newEntityID,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    entity: args.parent,
    id: args.factID,
    data: {
      type: "ordered-reference",
      value: args.newEntityID,
      position: args.position,
    },
    attribute: "card/block",
  });
  await ctx.assertFact({
    entity: args.newEntityID,
    data: { type: "block-type-union", value: args.type },
    attribute: "block/type",
  });
  // A group's children are a plain linear document, not list items.
  let [parentType] = args.list
    ? []
    : await ctx.scanIndex.eav(args.parent, "block/type");
  let parentIsBlock = !!parentType && parentType.data.value !== "group";
  if (args.list || parentIsBlock) {
    await ctx.assertFact({
      entity: args.newEntityID,
      attribute: "block/is-list",
      data: { type: "boolean", value: true },
    });
  }
  if (args.list?.listStyle) {
    await ctx.assertFact({
      entity: args.newEntityID,
      attribute: "block/list-style",
      data: { type: "list-style-union", value: args.list.listStyle },
    });
  }
  if (args.list?.checklist !== undefined) {
    await ctx.assertFact({
      entity: args.newEntityID,
      attribute: "block/check-list",
      data: { type: "boolean", value: args.list.checklist },
    });
  }
};

type TableAxis = TableAxisInput;
type TableTarget = { table: string; permission_set: string };
type TableAxisKind = "row" | "column";
type TableAlignment = "left" | "center" | "right";

async function prefetchTable(table: string, ctx: MutationContext) {
  if (!ctx.prefetch) return;
  await ctx.prefetch([table]);
  const rows = await ctx.scanIndex.eav(table, "table/row");
  const columns = await ctx.scanIndex.eav(table, "table/column");
  await ctx.prefetch([...rows, ...columns].map((ref) => ref.data.value));
  const cellIDs: string[] = [];
  for (const row of rows) {
    for (const cell of await ctx.scanIndex.eav(
      row.data.value,
      "table/row/cell",
    ))
      cellIDs.push(cell.data.value);
  }
  await ctx.prefetch(cellIDs);
}

async function tableAxis(
  table: string,
  axis: TableAxisKind,
  ctx: MutationContext,
) {
  return (await ctx.scanIndex.eav(table, `table/${axis}`)).toSorted(byPosition);
}

async function createTableCell(
  row: string,
  column: string,
  permission_set: string,
  ctx: MutationContext,
) {
  const { cell, facts } = tableCellFacts(row, column);
  await ctx.createEntity({ entityID: cell, permission_set });
  await assertFact(facts, ctx);
  return cell;
}

async function tableRowCells(row: string, ctx: MutationContext) {
  const entries = (await ctx.scanIndex.eav(row, "table/row/cell")).toSorted(
    byPosition,
  );
  const cells = new Map<string, string>();
  for (const entry of entries) {
    const [column] = await ctx.scanIndex.eav(
      entry.data.value,
      "table/cell/column",
    );
    if (column && !cells.has(column.data.value))
      cells.set(column.data.value, entry.data.value);
  }
  return cells;
}

async function createTableAxis(
  target: TableTarget,
  axis: TableAxisKind,
  item: TableAxis,
  position: string,
  ctx: MutationContext,
) {
  await ctx.createEntity({
    entityID: item.entityID,
    permission_set: target.permission_set,
  });
  await ctx.assertFact({
    id: item.factID,
    entity: target.table,
    attribute: `table/${axis}`,
    data: { type: "ordered-reference", value: item.entityID, position },
  });
}

async function deleteTableRowEntity(row: string, ctx: MutationContext) {
  for (const cell of await ctx.scanIndex.eav(row, "table/row/cell"))
    await deleteTableCell(cell.data.value, ctx);
  await ctx.deleteEntity(row);
}

async function deleteTableCellComments(cell: string, ctx: MutationContext) {
  for (const comment of await ctx.scanIndex.eav(cell, "block/comment"))
    await deleteEditorCommentThread(comment.data.value, comment.id, ctx);
}

async function deleteTableCell(cell: string, ctx: MutationContext) {
  await deleteTableCellComments(cell, ctx);
  await ctx.deleteEntity(cell);
}

async function deleteTableDescendants(table: string, ctx: MutationContext) {
  await prefetchTable(table, ctx);
  for (const row of await tableAxis(table, "row", ctx))
    await deleteTableRowEntity(row.data.value, ctx);
  for (const column of await tableAxis(table, "column", ctx))
    await ctx.deleteEntity(column.data.value);
}

const createTable: Mutation<
  TableTarget &
    TableGraphInput & {
      parent: string;
      tableFactID: string;
      position: string;
      existingBlock?: boolean;
    }
> = async (args, ctx) => {
  if (!validTableSize(args.rows.length, args.columns.length)) return;
  const entityIDs = [
    args.table,
    ...args.rows.map((r) => r.entityID),
    ...args.columns.map((c) => c.entityID),
  ];
  if (new Set(entityIDs).size !== entityIDs.length) return;
  const graph = buildTableGraph(args);
  await ctx.prefetch?.(
    [args.parent, args.table, ...graph.entities],
    [
      args.tableFactID,
      ...graph.facts.flatMap((fact) => (fact.id ? [fact.id] : [])),
    ],
  );
  if (args.existingBlock) {
    const [type] = await ctx.scanIndex.eav(args.table, "block/type");
    if (!type || !["text", "heading", "blockquote"].includes(type.data.value))
      return;
    await ctx.assertFact({
      entity: args.table,
      attribute: "block/type",
      data: { type: "block-type-union", value: "table" },
    });
  } else {
    await addBlock(
      {
        parent: args.parent,
        permission_set: args.permission_set,
        newEntityID: args.table,
        factID: args.tableFactID,
        type: "table",
        position: args.position,
      },
      ctx,
    );
  }

  for (const entityID of graph.entities)
    await ctx.createEntity({ entityID, permission_set: args.permission_set });
  await assertFact(graph.facts, ctx);
};

// Inserting or moving between concurrent siblings may encounter identical
// fractional keys. Reindex only that case, preserving the order by fact id.
async function writeTableAxisOrder(
  args: { table: string; axis: TableAxisKind },
  order: TableAxis[],
  index: number,
  positions: Map<string, string>,
  ctx: MutationContext,
) {
  const before = positions.get(order[index - 1]?.factID) ?? null;
  const after = positions.get(order[index + 1]?.factID) ?? null;
  const keys =
    before !== null && before === after
      ? generateNKeysBetween(null, null, order.length)
      : null;
  for (const [i, item] of order.entries()) {
    if (!keys && i !== index) continue;
    await ctx.assertFact({
      id: item.factID,
      entity: args.table,
      attribute: `table/${args.axis}`,
      data: {
        type: "ordered-reference",
        value: item.entityID,
        position: keys?.[i] ?? generateKeyBetween(before, after),
      },
    });
  }
}

const editTableAxis: Mutation<
  TableTarget & {
    axis: TableAxisKind;
    change:
      | {
          type: "add";
          item: TableAxis;
          before?: string;
          after?: string;
          duplicate?: string;
        }
      | { type: "delete"; entity: string }
      | { type: "move"; entity: string; target: string };
  }
> = async (args, ctx) => {
  const { axis, table, change } = args;
  await prefetchTable(table, ctx);
  const entries = await tableAxis(table, axis, ctx);
  const other = await tableAxis(table, axis === "row" ? "column" : "row", ctx);
  if (!entries.length || !other.length) return;
  const [header] =
    axis === "row" ? await ctx.scanIndex.eav(table, "table/header-row") : [];
  const order = entries.map((fact) => ({
    entityID: fact.data.value,
    factID: fact.id,
  }));
  const positions = new Map(
    entries.map((fact) => [fact.id, fact.data.position]),
  );

  if (change.type === "add") {
    if (!validTableSize(entries.length + 1, other.length)) return;
    const anchor = change.duplicate ?? change.before ?? change.after;
    const anchorIndex = anchor
      ? order.findIndex((item) => item.entityID === anchor)
      : order.length - 1;
    if (anchorIndex < 0) return;
    const index = anchorIndex + (change.before ? 0 : 1);
    if (index === 0 && header?.data.value === order[0].entityID) return;
    const source = change.duplicate;
    const sourceRow =
      source && axis === "row" ? await tableRowCells(source, ctx) : null;
    if (ctx.prefetch) {
      const additions = other.map((fact) =>
        axis === "row"
          ? tableCellFacts(change.item.entityID, fact.data.value)
          : tableCellFacts(fact.data.value, change.item.entityID),
      );
      await ctx.prefetch(
        [change.item.entityID, ...additions.map((item) => item.cell)],
        [change.item.factID, ...additions.map((item) => item.facts[0].id)],
      );
    }
    await ctx.createEntity({
      entityID: change.item.entityID,
      permission_set: args.permission_set,
    });
    order.splice(index, 0, change.item);
    await writeTableAxisOrder(args, order, index, positions, ctx);
    if (source && axis === "column") {
      const [alignment] = await ctx.scanIndex.eav(
        source,
        "table/column/alignment",
      );
      if (alignment)
        await ctx.assertFact({
          entity: change.item.entityID,
          attribute: "table/column/alignment",
          data: alignment.data,
        });
    }
    for (const fact of other) {
      const pair =
        axis === "row"
          ? [change.item.entityID, fact.data.value]
          : [fact.data.value, change.item.entityID];
      const cell = await createTableCell(
        pair[0],
        pair[1],
        args.permission_set,
        ctx,
      );
      const original = sourceRow
        ? sourceRow.get(fact.data.value)
        : source && (await tableRowCells(fact.data.value, ctx)).get(source);
      if (!original) continue;
      const [text] = await ctx.scanIndex.eav(original, "block/text");
      if (text)
        await ctx.assertFact({
          id: tableTextFactID(cell),
          entity: cell,
          attribute: "block/text",
          data: { ...text.data, value: copyTableCellText(text.data.value) },
        });
    }
    return;
  }

  const index = order.findIndex((item) => item.entityID === change.entity);
  if (index < 0) return;
  if (change.type === "move") {
    const destination = order.findIndex(
      (item) => item.entityID === change.target,
    );
    if (
      destination < 0 ||
      destination === index ||
      header?.data.value === change.entity ||
      header?.data.value === change.target
    )
      return;
    const [moving] = order.splice(index, 1);
    order.splice(destination, 0, moving);
    await writeTableAxisOrder(args, order, destination, positions, ctx);
    return;
  }

  if (entries.length === 1) return;
  if (axis === "row") {
    if (header?.data.value === change.entity) {
      const replacement = order.find(
        (item) => item.entityID !== change.entity,
      )!;
      await ctx.assertFact({
        id: header.id,
        entity: table,
        attribute: "table/header-row",
        data: { type: "reference", value: replacement.entityID },
      });
    }
    await deleteTableRowEntity(change.entity, ctx);
  } else {
    for (const row of other) {
      for (const entry of await ctx.scanIndex.eav(
        row.data.value,
        "table/row/cell",
      )) {
        const [column] = await ctx.scanIndex.eav(
          entry.data.value,
          "table/cell/column",
        );
        if (column?.data.value === change.entity)
          await deleteTableCell(entry.data.value, ctx);
      }
    }
    await ctx.deleteEntity(change.entity);
  }
};

const ensureTableCell: Mutation<
  TableTarget & { row: string; column: string }
> = async (args, ctx) => {
  const { table, row, column } = args;
  if (!(await tableAxis(table, "row", ctx)).some((r) => r.data.value === row))
    return;
  if (
    !(await tableAxis(table, "column", ctx)).some(
      (c) => c.data.value === column,
    )
  )
    return;
  if (
    (await ctx.scanIndex.eav(tableCellID(row, column), "table/cell/column"))
      .length
  )
    return;
  if ((await tableRowCells(row, ctx)).has(column)) return;
  await createTableCell(row, column, args.permission_set, ctx);
};

const pasteTableGrid: Mutation<
  TableTarget & {
    row: string;
    column: string;
    generation: string;
    extraRows: TableAxis[];
    extraColumns: TableAxis[];
    values: string[][];
  }
> = async (args, ctx) => {
  await prefetchTable(args.table, ctx);
  const rows = (await tableAxis(args.table, "row", ctx)).map(
    (f) => f.data.value,
  );
  const columns = (await tableAxis(args.table, "column", ctx)).map(
    (f) => f.data.value,
  );
  const firstRow = rows.indexOf(args.row);
  const firstColumn = columns.indexOf(args.column);
  const width = args.values[0]?.length ?? 0;
  if (
    firstRow < 0 ||
    firstColumn < 0 ||
    !width ||
    args.values.some((row) => row.length !== width)
  )
    return;
  const height = Math.max(rows.length, firstRow + args.values.length);
  const totalWidth = Math.max(columns.length, firstColumn + width);
  if (!validTableSize(args.values.length, width)) return;
  const expands = height !== rows.length || totalWidth !== columns.length;
  if (expands && !validTableSize(height, totalWidth)) return;
  if (
    height - rows.length > args.extraRows.length ||
    totalWidth - columns.length > args.extraColumns.length
  )
    return;

  const newRows = args.extraRows.slice(0, height - rows.length);
  const newColumns = args.extraColumns.slice(0, totalWidth - columns.length);
  const additions = [...newRows, ...newColumns];
  const rowIDs = [...rows, ...newRows.map((row) => row.entityID)];
  const columnIDs = [
    ...columns,
    ...newColumns.map((column) => column.entityID),
  ];
  if (
    new Set([args.table, ...rowIDs, ...columnIDs]).size !==
    1 + height + totalWidth
  )
    return;
  const cellLookups = ctx.prefetch
    ? rowIDs.flatMap((row) =>
        columnIDs.map((column) => tableCellFacts(row, column)),
      )
    : [];
  await ctx.prefetch?.(
    [
      ...additions.map((item) => item.entityID),
      ...cellLookups.map((item) => item.cell),
    ],
    [
      ...additions.map((item) => item.factID),
      ...cellLookups.map((item) => item.facts[0].id),
    ],
  );
  async function append(axis: TableAxisKind, items: TableAxis[]) {
    const last = (await tableAxis(args.table, axis, ctx)).at(-1);
    const keys = generateNKeysBetween(
      last?.data.position ?? null,
      null,
      items.length,
    );
    for (const [i, item] of items.entries())
      await createTableAxis(args, axis, item, keys[i], ctx);
  }
  if (newRows.length) await append("row", newRows);
  if (newColumns.length) await append("column", newColumns);
  for (const row of newRows)
    for (const column of columnIDs)
      await createTableCell(row.entityID, column, args.permission_set, ctx);
  for (const row of rows)
    for (const column of newColumns)
      await createTableCell(row, column.entityID, args.permission_set, ctx);
  for (const [i, row] of args.values.entries()) {
    const rowID = rowIDs[firstRow + i];
    const cells = await tableRowCells(rowID, ctx);
    for (const [j, value] of row.entries()) {
      const column = columnIDs[firstColumn + j];
      const cell =
        cells.get(column) ??
        (await createTableCell(rowID, column, args.permission_set, ctx));
      const [previous] = await ctx.scanIndex.eav(cell, "block/text");
      await deleteTableCellComments(cell, ctx);
      // Retraction is intentional: asserting block/text merges Yjs documents.
      if (previous) await ctx.retractFact(previous.id);
      if (value)
        await ctx.assertFact({
          id: tableTextFactID(cell, args.generation),
          entity: cell,
          attribute: "block/text",
          data: { type: "text", value },
        });
      await ctx.assertFact({
        id: v5("text-generation", cell),
        entity: cell,
        attribute: "table/cell/text-generation",
        data: { type: "string", value: args.generation },
      });
    }
  }
};

const editTableCellText: Mutation<{
  cell: string;
  generation: string;
  value: string;
}> = async (args, ctx) => {
  const [column] = await ctx.scanIndex.eav(args.cell, "table/cell/column");
  if (!column) return;
  const [generation] = await ctx.scanIndex.eav(
    args.cell,
    "table/cell/text-generation",
  );
  // A grid paste replaces the cell. Ignore writes from peers still editing the replaced generation.
  if ((generation?.data.value ?? "") !== args.generation) return;
  await ctx.assertFact({
    id: tableTextFactID(args.cell, args.generation),
    entity: args.cell,
    attribute: "block/text",
    data: { type: "text", value: args.value },
  });
};

const setTableHeaderRow: Mutation<{ table: string; enabled: boolean }> = async (
  args,
  ctx,
) => {
  const [existing] = await ctx.scanIndex.eav(args.table, "table/header-row");
  if (!args.enabled) {
    if (existing) await ctx.retractFact(existing.id);
    return;
  }
  const [first] = await tableAxis(args.table, "row", ctx);
  if (first)
    await ctx.assertFact({
      id: existing?.id ?? v5("header-row", args.table),
      entity: args.table,
      attribute: "table/header-row",
      data: { type: "reference", value: first.data.value },
    });
};

const setTableColumnAlignment: Mutation<{
  table: string;
  column: string;
  alignment: TableAlignment;
}> = async (args, ctx) => {
  if (
    !(await tableAxis(args.table, "column", ctx)).some(
      (c) => c.data.value === args.column,
    )
  )
    return;
  await ctx.assertFact({
    entity: args.column,
    attribute: "table/column/alignment",
    data: { type: "text-alignment-type-union", value: args.alignment },
  });
};

const addLastBlock: Mutation<{
  parent: string;
  factID: string;
  entity: string;
}> = async (args, ctx) => {
  let children = await ctx.scanIndex.eav(args.parent, "card/block");
  let lastChild = children.toSorted(byPosition)[children.length - 1];
  await ctx.assertFact({
    entity: args.parent,
    id: args.factID,
    attribute: "card/block",
    data: {
      type: "ordered-reference",
      value: args.entity,
      position: generateKeyBetween(lastChild?.data.position || null, null),
    },
  });
};

const moveBlock: Mutation<{
  oldParent: string;
  block: string;
  newParent: string;
  position:
    | { type: "first" }
    | { type: "end" }
    | { type: "before"; entity: string }
    | { type: "after"; entity: string };
}> = async (args, ctx) => {
  let children = (
    await ctx.scanIndex.eav(args.oldParent, "card/block")
  ).toSorted(byPosition);
  let newSiblings = (
    await ctx.scanIndex.eav(args.newParent, "card/block")
  ).toSorted(byPosition);
  let block = children.find((f) => f.data.value === args.block);
  if (!block) return;
  // Move by overwriting the block's existing card/block fact in place (reusing
  // its id) rather than retract-then-assert. assertFact captures the old
  // (parent, position) as the single undo entry, so undo/redo of a move never
  // passes through an intermediate state where the fact is gone and the block
  // disappears.
  let newPosition;
  let pos = args.position;
  switch (pos.type) {
    case "first": {
      newPosition = generateKeyBetween(
        null,
        newSiblings[0]?.data.position || null,
      );
      break;
    }
    case "end": {
      newPosition = generateKeyBetween(
        newSiblings[newSiblings.length - 1]?.data.position || null,
        null,
      );
      break;
    }
    case "before": {
      let index = newSiblings.findIndex((f) => f.data.value == pos.entity);
      newPosition = generateKeyBetween(
        (index > 0 && newSiblings[index - 1].data.position) || null,
        newSiblings[index]?.data.position || null,
      );
      break;
    }
    case "after": {
      let index = newSiblings.findIndex((f) => f.data.value == pos?.entity);
      newPosition = generateKeyBetween(
        newSiblings[index]?.data.position || null,
        newSiblings[index + 1]?.data.position || null,
      );
    }
  }
  await ctx.assertFact({
    id: block.id,
    entity: args.newParent,
    attribute: "card/block",
    data: {
      type: "ordered-reference",
      value: block.data.value,
      position: newPosition,
    },
  });
};
const moveChildren: Mutation<{
  oldParent: string;
  newParent: string;
  after: string | null;
}> = async (args, ctx) => {
  let children = (
    await ctx.scanIndex.eav(args.oldParent, "card/block")
  ).toSorted(byPosition);
  let newSiblings = (
    await ctx.scanIndex.eav(args.newParent, "card/block")
  ).toSorted(byPosition);
  let index = newSiblings.findIndex((f) => f.data.value === args.after);
  let newPosition = generateKeyBetween(
    newSiblings[index]?.data.position || null,
    newSiblings[index + 1]?.data.position || null,
  );
  for (let child of children) {
    // Reparent each child by overwriting its existing card/block fact in place
    // (reusing its id) rather than retract-then-assert. assertFact captures the
    // old (parent, position) as the single undo entry, so undo/redo of the move
    // never passes through an intermediate state where the child fact is gone.
    await ctx.assertFact({
      id: child.id,
      entity: args.newParent,
      attribute: "card/block",
      data: {
        type: "ordered-reference",
        value: child.data.value,
        position: newPosition,
      },
    });
    newPosition = generateKeyBetween(
      newPosition,
      newSiblings[index + 1]?.data.position || null,
    );
  }
};

// Relocate a contiguous run of blocks (e.g. a folded heading's whole section)
// under the same parent, packing them just after `after` (or at the start when
// null) while preserving their relative order. Each block's card/block fact is
// overwritten in place (reusing its id) so the whole move is one undo entry.
const moveBlocks: Mutation<{
  parent: string;
  blocks: string[];
  after: string | null;
}> = async (args, ctx) => {
  let children = (await ctx.scanIndex.eav(args.parent, "card/block")).toSorted(
    byPosition,
  );
  let movingIds = new Set(args.blocks);
  let moving = args.blocks
    .map((v) => children.find((c) => c.data.value === v))
    .filter((c): c is NonNullable<typeof c> => !!c);
  if (moving.length === 0) return;
  let rest = children.filter((c) => !movingIds.has(c.data.value));
  let anchorIndex =
    args.after === null
      ? -1
      : rest.findIndex((c) => c.data.value === args.after);
  let before = rest[anchorIndex]?.data.position || null;
  let after = rest[anchorIndex + 1]?.data.position || null;
  let position = generateKeyBetween(before, after);
  for (let block of moving) {
    await ctx.assertFact({
      id: block.id,
      entity: args.parent,
      attribute: "card/block",
      data: {
        type: "ordered-reference",
        value: block.data.value,
        position,
      },
    });
    position = generateKeyBetween(position, after);
  }
};

const outdentBlock: Mutation<{
  oldParent: string;
  newParent: string;
  after: string;
  block: string;
  excludeFromSiblings?: string[];
}> = async (args, ctx) => {
  //we should be able to get normal siblings here as we care only about one level
  let newSiblings = (
    await ctx.scanIndex.eav(args.newParent, "card/block")
  ).toSorted(byPosition);
  let currentSiblings = (
    await ctx.scanIndex.eav(args.oldParent, "card/block")
  ).toSorted(byPosition);

  let currentFactIndex = currentSiblings.findIndex(
    (f) => f.data.value === args.block,
  );
  if (currentFactIndex === -1) return;
  // Bail before the writes below: a missing anchor here is a clean no-op, but
  // checking afterward would reparent the siblings under the block while leaving
  // the block itself unmoved, orphaning them and dropping them from the document.
  let index = newSiblings.findIndex((f) => f.data.value === args.after);
  if (index === -1) return;
  // Filter out blocks that are being processed separately (e.g., in multi-select outdent)
  let excludeSet = new Set(args.excludeFromSiblings || []);
  let currentSiblingsAfter = currentSiblings
    .slice(currentFactIndex + 1)
    .filter((sib) => !excludeSet.has(sib.data.value));
  let currentChildren = (
    await ctx.scanIndex.eav(args.block, "card/block")
  ).toSorted(byPosition);
  let lastPosition =
    currentChildren[currentChildren.length - 1]?.data.position || null;
  for (let sib of currentSiblingsAfter) {
    lastPosition = generateKeyBetween(lastPosition, null);
    // Reparent the sibling under the block by overwriting its card/block fact in
    // place (reusing its id) rather than retract-then-assert, so undo/redo of the
    // outdent never passes through an intermediate state where the sibling is gone.
    await ctx.assertFact({
      entity: args.block,
      id: sib.id,
      attribute: "card/block",
      data: {
        type: "ordered-reference",
        position: lastPosition,
        value: sib.data.value,
      },
    });
  }

  let newPosition = generateKeyBetween(
    newSiblings[index]?.data.position,
    newSiblings[index + 1]?.data.position || null,
  );
  // Move the block to its new parent by overwriting its existing card/block fact
  // in place (reusing its id) rather than retract-then-assert, so undo/redo of
  // the outdent never passes through an intermediate state where the block is
  // gone (its reparented children would be momentarily orphaned).
  await ctx.assertFact({
    id: currentSiblings[currentFactIndex].id,
    entity: args.newParent,
    attribute: "card/block",
    data: {
      type: "ordered-reference",
      position: newPosition,
      value: args.block,
    },
  });
};

const addEmbeddedCanvasBlock: Mutation<{
  permission_set: string;
  blockEntity: string;
  pageEntity: string;
  width: number;
  height: number;
}> = async (args, ctx) => {
  await ctx.createEntity({
    entityID: args.pageEntity,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    entity: args.blockEntity,
    attribute: "block/card",
    data: { type: "reference", value: args.pageEntity },
  });
  await ctx.assertFact({
    attribute: "page/type",
    entity: args.pageEntity,
    data: { type: "page-type-union", value: "canvas" },
  });
  await ctx.assertFact({
    entity: args.pageEntity,
    attribute: "canvas/fixed-width",
    data: { type: "number", value: args.width },
  });
  await ctx.assertFact({
    entity: args.pageEntity,
    attribute: "canvas/fixed-height",
    data: { type: "number", value: args.height },
  });
};

const addPageLinkBlock: Mutation<{
  type: "canvas" | "doc";
  permission_set: string;
  blockEntity: string;
  firstBlockEntity: string;
  firstBlockFactID: string;
  pageEntity: string;
  display?: PageLinkDisplay;
}> = async (args, ctx) => {
  await ctx.createEntity({
    entityID: args.pageEntity,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    entity: args.blockEntity,
    attribute: "block/card",
    data: { type: "reference", value: args.pageEntity },
  });
  if (isPageLinkDisplay(args.display))
    await ctx.assertFact({
      entity: args.blockEntity,
      attribute: "page-link/display",
      data: { type: "page-link-display-union", value: args.display },
    });
  await ctx.assertFact({
    attribute: "page/type",
    entity: args.pageEntity,
    data: { type: "page-type-union", value: args.type },
  });
  await addBlock(
    {
      factID: args.firstBlockFactID,
      permission_set: args.permission_set,
      newEntityID: args.firstBlockEntity,
      type: "heading",
      parent: args.pageEntity,
      position: "a0",
    },
    ctx,
  );
};

const retractFact: Mutation<{ factID: string }> = async (args, ctx) => {
  await ctx.retractFact(args.factID);
};

// Add a content page to a publication draft leaflet's nav. A doc page is
// seeded with a single empty text block; a canvas page starts empty.
const addPublicationNavPage: Mutation<{
  rootEntity: string;
  pageEntity: string;
  permission_set: string;
  navFactID: string;
  route: string;
  title: string;
  pageType?: "doc" | "canvas";
  firstBlockEntity: string;
  firstBlockFactID: string;
}> = async (args, ctx) => {
  let pageType = args.pageType ?? "doc";
  let entries = await ctx.scanIndex.eav(args.rootEntity, "root/page");
  let last = entries.toSorted(byPosition)[entries.length - 1];
  await ctx.createEntity({
    entityID: args.pageEntity,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    id: args.navFactID,
    entity: args.rootEntity,
    attribute: "root/page",
    data: {
      type: "ordered-reference",
      value: args.pageEntity,
      position: generateKeyBetween(last?.data.position || null, null),
    },
  });
  await ctx.assertFact({
    entity: args.pageEntity,
    attribute: "page/type",
    data: { type: "page-type-union", value: pageType },
  });
  await ctx.assertFact({
    entity: args.pageEntity,
    attribute: "page/route",
    data: { type: "string", value: args.route },
  });
  await ctx.assertFact({
    entity: args.pageEntity,
    attribute: "page/title",
    data: { type: "string", value: args.title },
  });
  if (pageType === "canvas") return;
  await addBlock(
    {
      factID: args.firstBlockFactID,
      permission_set: args.permission_set,
      newEntityID: args.firstBlockEntity,
      type: "text",
      parent: args.pageEntity,
      position: "a0",
    },
    ctx,
  );
};

// Add an external link tab: same root/page list as content pages, but with an
// external url and no content.
const addPublicationNavLink: Mutation<{
  rootEntity: string;
  linkEntity: string;
  permission_set: string;
  navFactID: string;
  url: string;
  title: string;
}> = async (args, ctx) => {
  let entries = await ctx.scanIndex.eav(args.rootEntity, "root/page");
  let last = entries.toSorted(byPosition)[entries.length - 1];
  await ctx.createEntity({
    entityID: args.linkEntity,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    id: args.navFactID,
    entity: args.rootEntity,
    attribute: "root/page",
    data: {
      type: "ordered-reference",
      value: args.linkEntity,
      position: generateKeyBetween(last?.data.position || null, null),
    },
  });
  await ctx.assertFact({
    entity: args.linkEntity,
    attribute: "page/external-url",
    data: { type: "string", value: args.url },
  });
  await ctx.assertFact({
    entity: args.linkEntity,
    attribute: "page/title",
    data: { type: "string", value: args.title },
  });
};

const removePublicationNavEntry: Mutation<{
  rootEntity: string;
  entity: string;
}> = async (args, ctx) => {
  let entries = await ctx.scanIndex.eav(args.rootEntity, "root/page");
  let fact = entries.find((f) => f.data.value === args.entity);
  if (fact) await ctx.retractFact(fact.id);
  await ctx.deleteEntity(args.entity);
};

// Pass `parent` when it may be a canvas group: a group with nothing left in it
// is removed along with its last block.
const removeBlock: Mutation<
  | { blockEntity: string; parent?: string }
  | { blockEntity: string; parent?: string }[]
> = async (args, ctx) => {
  for (let block of [args].flat()) {
    let [type] = await ctx.scanIndex.eav(block.blockEntity, "block/type");
    if (type?.data.value === "group")
      await removeDescendants(block.blockEntity, ctx);
    if (type?.data.value === "table")
      await deleteTableDescendants(block.blockEntity, ctx);
    if (type?.data.value === "questions")
      for (let answer of await ctx.scanIndex.eav(
        block.blockEntity,
        "questions/answer",
      ))
        await removeAnswer(answer.data.value, ctx);
    let [image] = await ctx.scanIndex.eav(block.blockEntity, "block/image");
    await ctx.runOnServer(async ({ supabase }) => {
      if (image) await enqueueBlobCleanup(supabase, image.data.src);
    });
    await ctx.runOnClient(async () => {
      if (image) {
        // Release the local preview's object URL.
        let localSrc = localImages.get(image.data.src);
        if (localSrc) {
          URL.revokeObjectURL(localSrc);
          localImages.delete(image.data.src);
        }
        clearImageUploadStatus(image.data.src);
      }
    });
    await ctx.deleteEntity(block.blockEntity);
    if (!block.parent) continue;
    let [parentType] = await ctx.scanIndex.eav(block.parent, "block/type");
    if (
      parentType?.data.value === "group" &&
      (await ctx.scanIndex.eav(block.parent, "card/block")).length === 0
    )
      await removeBlock({ blockEntity: block.parent }, ctx);
  }
};

async function removeAnswer(answerEntity: string, ctx: MutationContext) {
  await removeDescendants(answerEntity, ctx);
  await ctx.deleteEntity(answerEntity);
}

async function removeDescendants(entity: string, ctx: MutationContext) {
  for (let child of await ctx.scanIndex.eav(entity, "card/block")) {
    await removeDescendants(child.data.value, ctx);
    await removeBlock({ blockEntity: child.data.value }, ctx);
  }
}

const deleteEntity: Mutation<{ entity: string }> = async (args, ctx) => {
  await ctx.deleteEntity(args.entity);
};

// A cardinality-many fact's id must come from the caller: the client and the
// server run every mutation independently, so an id generated inside the
// mutation diverges between them and any later write that reuses the client's
// id lands as a second fact on the server.
export type AssertFactInput<A extends Attribute> =
  Attributes[A]["cardinality"] extends "many"
    ? Fact<A>
    : Omit<Fact<A>, "id"> & { id?: string };
export type FactInput = { [k in Attribute]: AssertFactInput<k> }[Attribute];
const assertFact: Mutation<FactInput | Array<FactInput>> = async (
  args,
  ctx,
) => {
  const batch = Array.isArray(args) ? args : [args];
  if (batch.length > 100)
    await ctx.prefetch?.(
      batch.map((f) => f.entity),
      batch.flatMap((f) => (f.id ? [f.id] : [])),
    );
  for (const f of batch) {
    await ctx.assertFact(f);
  }
};

const increaseHeadingLevel: Mutation<{ entityID: string }> = async (
  args,
  ctx,
) => {
  let blockType = (await ctx.scanIndex.eav(args.entityID, "block/type"))[0];
  let headinglevel = (
    await ctx.scanIndex.eav(args.entityID, "block/heading-level")
  )[0];
  if (blockType?.data.value !== "heading")
    await ctx.assertFact({
      entity: args.entityID,
      attribute: "block/type",
      data: { type: "block-type-union", value: "heading" },
    });

  if (!headinglevel || blockType?.data.value !== "heading") {
    return await ctx.assertFact({
      entity: args.entityID,
      attribute: "block/heading-level",
      data: { type: "number", value: 1 },
    });
  }
  if (headinglevel?.data.value === 3) return;
  return await ctx.assertFact({
    entity: args.entityID,
    attribute: "block/heading-level",
    data: { type: "number", value: headinglevel.data.value + 1 },
  });
};

const moveBlockUp: Mutation<{ entityID: string; parent: string }> = async (
  args,
  ctx,
) => {
  let children = (await ctx.scanIndex.eav(args.parent, "card/block")).toSorted(
    byPosition,
  );
  let index = children.findIndex((f) => f.data.value === args.entityID);
  if (index === -1) return;
  let next = children[index - 1];
  if (!next) return;
  // Reorder by overwriting the block's card/block fact in place (reusing its
  // id), so the move is a single undo entry and undo/redo never blanks the
  // block through an intermediate retracted state.
  await ctx.assertFact({
    id: children[index].id,
    entity: args.parent,
    attribute: "card/block",
    data: {
      type: "ordered-reference",
      position: generateKeyBetween(
        children[index - 2]?.data.position || null,
        next.data.position,
      ),
      value: args.entityID,
    },
  });
};
const moveBlockDown: Mutation<{
  entityID: string;
  parent: string;
  // Used only when the block is already last: a new empty block is inserted
  // above it. Generated by the caller so both sides create the same entity.
  newBlock?: { permission_set: string; entityID: string; factID: string };
}> = async (args, ctx) => {
  let children = (await ctx.scanIndex.eav(args.parent, "card/block")).toSorted(
    byPosition,
  );
  let index = children.findIndex((f) => f.data.value === args.entityID);
  if (index === -1) return;
  let next = children[index + 1];
  if (!next) {
    if (!args.newBlock) return;
    let previousBlock = children[index - 1];
    let position = generateKeyBetween(
      previousBlock?.data.position || null,
      children[index].data.position,
    );

    await addBlock(
      {
        parent: args.parent,
        permission_set: args.newBlock.permission_set,
        factID: args.newBlock.factID,
        type: "text",
        newEntityID: args.newBlock.entityID,
        position,
      },
      ctx,
    );
    return;
  }
  // Reorder by overwriting the block's card/block fact in place (reusing its
  // id), so the move is a single undo entry and undo/redo never blanks the
  // block through an intermediate retracted state.
  await ctx.assertFact({
    id: children[index].id,
    entity: args.parent,
    attribute: "card/block",
    data: {
      type: "ordered-reference",
      position: generateKeyBetween(
        next.data.position,
        children[index + 2]?.data.position || null,
      ),
      value: args.entityID,
    },
  });
};

const createEntity: Mutation<
  Array<{ entityID: string; permission_set: string }>
> = async (args, ctx) => {
  for (let newentity of args) {
    await ctx.createEntity(newentity);
  }
};

const createDraft: Mutation<{
  mailboxEntity: string;
  newEntity: string;
  permission_set: string;
  firstBlockEntity: string;
  firstBlockFactID: string;
}> = async (args, ctx) => {
  let [existingDraft] = await ctx.scanIndex.eav(
    args.mailboxEntity,
    "mailbox/draft",
  );
  if (existingDraft) return;
  await ctx.createEntity({
    entityID: args.newEntity,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    entity: args.mailboxEntity,
    attribute: "mailbox/draft",
    data: { type: "reference", value: args.newEntity },
  });
  await addBlock(
    {
      factID: args.firstBlockFactID,
      permission_set: args.permission_set,
      newEntityID: args.firstBlockEntity,
      type: "text",
      parent: args.newEntity,
      position: "a0",
    },
    ctx,
  );
};

// Starts the author's answer to a question: an entity under the questions
// block holding the answer's blocks, seeded with one text block.
const createQuestionAnswer: Mutation<{
  blockEntity: string;
  answerEntity: string;
  answerFactID: string;
  question: string;
  permission_set: string;
  firstBlockEntity: string;
  firstBlockFactID: string;
}> = async (args, ctx) => {
  let existing = await ctx.scanIndex.eav(args.blockEntity, "questions/answer");
  for (let answer of existing) {
    let [question] = await ctx.scanIndex.eav(
      answer.data.value,
      "answer/question",
    );
    if (question?.data.value === args.question) return;
  }
  await ctx.createEntity({
    entityID: args.answerEntity,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    id: args.answerFactID,
    entity: args.blockEntity,
    attribute: "questions/answer",
    data: { type: "reference", value: args.answerEntity },
  });
  await ctx.assertFact({
    entity: args.answerEntity,
    attribute: "answer/question",
    data: { type: "string", value: args.question },
  });
  await addBlock(
    {
      factID: args.firstBlockFactID,
      permission_set: args.permission_set,
      newEntityID: args.firstBlockEntity,
      type: "text",
      parent: args.answerEntity,
      position: "a0",
    },
    ctx,
  );
};

// Drops an answer the author decided not to publish (or edit): the entity,
// its blocks, and the block's reference to it.
const discardQuestionAnswer: Mutation<{
  blockEntity: string;
  answerEntity: string;
}> = async (args, ctx) => {
  let refs = await ctx.scanIndex.eav(args.blockEntity, "questions/answer");
  for (let ref of refs)
    if (ref.data.value === args.answerEntity) await ctx.retractFact(ref.id);
  await removeAnswer(args.answerEntity, ctx);
};

// Replaces the answer's blocks with `facts`, which sit on `entities`.
const restoreQuestionAnswer: Mutation<{
  answerEntity: string;
  permission_set: string;
  entities: string[];
  facts: FactInput[];
}> = async (args, ctx) => {
  await removeDescendants(args.answerEntity, ctx);
  for (let entityID of args.entities)
    await ctx.createEntity({ entityID, permission_set: args.permission_set });
  for (let fact of args.facts) await ctx.assertFact(fact);
};

const archiveDraft: Mutation<{
  mailboxEntity: string;
  archiveEntity: string;
  newBlockEntity: string;
  newBlockFactID: string;
  entity_set: string;
}> = async (args, ctx) => {
  let [existingDraft] = await ctx.scanIndex.eav(
    args.mailboxEntity,
    "mailbox/draft",
  );
  if (!existingDraft) return;

  let [archive] = await ctx.scanIndex.eav(
    args.mailboxEntity,
    "mailbox/archive",
  );
  let archiveEntity = archive?.data.value;
  if (!archive) {
    archiveEntity = args.archiveEntity;
    await ctx.createEntity({
      entityID: archiveEntity,
      permission_set: args.entity_set,
    });
    await ctx.assertFact({
      entity: args.mailboxEntity,
      attribute: "mailbox/archive",
      data: { type: "reference", value: archiveEntity },
    });
  }

  let archiveChildren = await ctx.scanIndex.eav(archiveEntity, "card/block");
  let firstChild = archiveChildren.toSorted(byPosition)[0];

  await ctx.createEntity({
    entityID: args.newBlockEntity,
    permission_set: args.entity_set,
  });
  await ctx.assertFact({
    entity: args.newBlockEntity,
    attribute: "block/type",
    data: { type: "block-type-union", value: "card" },
  });

  await ctx.assertFact({
    entity: args.newBlockEntity,
    attribute: "block/card",
    data: { type: "reference", value: existingDraft.data.value },
  });

  await ctx.assertFact({
    id: args.newBlockFactID,
    entity: archiveEntity,
    attribute: "card/block",
    data: {
      type: "ordered-reference",
      value: args.newBlockEntity,
      position: generateKeyBetween(null, firstChild?.data.position),
    },
  });

  await ctx.retractFact(existingDraft.id);
};

const retractAttribute: Mutation<{
  entity: string;
  attribute:
    | keyof FilterAttributes<{ cardinality: "one" }>
    | Array<keyof FilterAttributes<{ cardinality: "one" }>>;
}> = async (args, ctx) => {
  for (let a of [args.attribute].flat()) {
    let fact = (await ctx.scanIndex.eav(args.entity, a))[0];
    if (fact) await ctx.retractFact(fact.id);
  }
};

const toggleTodoState: Mutation<{ entityID: string }> = async (args, ctx) => {
  let [checked] = await ctx.scanIndex.eav(args.entityID, "block/check-list");
  if (!checked) {
    await ctx.assertFact({
      entity: args.entityID,
      attribute: "block/check-list",
      data: { type: "boolean", value: false },
    });
  } else if (!checked.data.value) {
    await ctx.assertFact({
      entity: args.entityID,
      attribute: "block/check-list",
      data: { type: "boolean", value: true },
    });
  } else {
    await ctx.retractFact(checked.id);
  }
};

const addPollOption: Mutation<{
  pollEntity: string;
  pollOptionEntity: string;
  pollOptionName: string;
  permission_set: string;
  factID: string;
}> = async (args, ctx) => {
  await ctx.createEntity({
    entityID: args.pollOptionEntity,
    permission_set: args.permission_set,
  });

  await ctx.assertFact({
    entity: args.pollOptionEntity,
    attribute: "poll-option/name",
    data: { type: "string", value: args.pollOptionName },
  });

  let children = await ctx.scanIndex.eav(args.pollEntity, "poll/options");
  let lastChild = children.toSorted(byPosition)[children.length - 1];

  await ctx.assertFact({
    entity: args.pollEntity,
    id: args.factID,
    attribute: "poll/options",
    data: {
      type: "ordered-reference",
      value: args.pollOptionEntity,
      position: generateKeyBetween(lastChild?.data.position || null, null),
    },
  });
};

const removePollOption: Mutation<{
  optionEntity: string;
}> = async (args, ctx) => {
  await ctx.deleteEntity(args.optionEntity);
};

const addGalleryImage: Mutation<{
  galleryEntity: string;
  imageEntity: string;
  permission_set: string;
  factID: string;
  position?: string;
}> = async (args, ctx) => {
  await ctx.createEntity({
    entityID: args.imageEntity,
    permission_set: args.permission_set,
  });

  let position = args.position;
  if (!position) {
    let children = await ctx.scanIndex.eav(args.galleryEntity, "gallery/image");
    let lastChild = children.toSorted(byPosition)[children.length - 1];
    position = generateKeyBetween(lastChild?.data.position || null, null);
  }

  await ctx.assertFact({
    entity: args.galleryEntity,
    id: args.factID,
    attribute: "gallery/image",
    data: { type: "ordered-reference", value: args.imageEntity, position },
  });
};

const removeGalleryImage: Mutation<{
  imageEntity: string;
}> = async (args, ctx) => {
  let [image] = await ctx.scanIndex.eav(args.imageEntity, "block/image");
  await ctx.runOnServer(async ({ supabase }) => {
    if (image) await enqueueBlobCleanup(supabase, image.data.src);
  });
  await ctx.runOnClient(async () => {
    if (image) {
      let localSrc = localImages.get(image.data.src);
      if (localSrc) {
        URL.revokeObjectURL(localSrc);
        localImages.delete(image.data.src);
      }
      clearImageUploadStatus(image.data.src);
    }
  });
  await ctx.deleteEntity(args.imageEntity);
};

const updatePublicationDraft: Mutation<{
  title?: string;
  description?: string;
  tags?: string[];
  localPublishedAt?: string | null;
  preferences?: {
    showInDiscover?: boolean;
    showComments?: boolean;
    showMentions?: boolean;
    showRecommends?: boolean;
  } | null;
}> = async (args, ctx) => {
  await ctx.runOnServer(async (serverCtx) => {
    const updates: {
      description?: string;
      title?: string;
      tags?: string[];
      preferences?: {
        showInDiscover?: boolean;
        showComments?: boolean;
        showMentions?: boolean;
        showRecommends?: boolean;
      } | null;
    } = {};
    if (args.description !== undefined) updates.description = args.description;
    if (args.title !== undefined) updates.title = args.title;
    if (args.tags !== undefined) updates.tags = args.tags;
    if (args.preferences !== undefined) updates.preferences = args.preferences;

    if (Object.keys(updates).length > 0) {
      // First try to update leaflets_in_publications (for publications)
      const { data: pubResult } = await serverCtx.supabase
        .from("leaflets_in_publications")
        .update(updates)
        .eq("leaflet", ctx.permission_token_id)
        .select("leaflet");

      // If no rows were updated in leaflets_in_publications,
      // try leaflets_to_documents (for standalone documents)
      if (!pubResult || pubResult.length === 0) {
        await serverCtx.supabase
          .from("leaflets_to_documents")
          .update(updates)
          .eq("leaflet", ctx.permission_token_id);
      }
    }
  });
  await ctx.runOnClient(async ({ tx }) => {
    if (args.title !== undefined) await tx.set("publication_title", args.title);
    if (args.description !== undefined)
      await tx.set("publication_description", args.description);
    if (args.tags !== undefined) await tx.set("publication_tags", args.tags);
    if (args.localPublishedAt !== undefined)
      await tx.set("publication_local_published_at", args.localPublishedAt);
    if (args.preferences !== undefined)
      await tx.set("post_preferences", args.preferences);
  });
};

const updateLeafletMetadata: Mutation<{
  title?: string;
  description?: string | null;
}> = async (args, ctx) => {
  await ctx.runOnServer(async (serverCtx) => {
    const updates: { title?: string; description?: string | null } = {};
    if (args.title !== undefined) updates.title = args.title;
    if (args.description !== undefined) updates.description = args.description;
    if (Object.keys(updates).length === 0) return;

    const { data: writerToken } = await serverCtx.supabase
      .from("permission_tokens")
      .select("root_entity, permission_token_rights(write)")
      .eq("id", ctx.permission_token_id)
      .single();
    if (!writerToken) return;
    const hasWrite = writerToken.permission_token_rights.some((r) => r.write);
    if (!hasWrite) return;

    await serverCtx.supabase
      .from("permission_tokens")
      .update(updates)
      .eq("root_entity", writerToken.root_entity);
  });
};

// Toggle a draft contributor (the byline for this draft). The selected dids
// live in the leaflet_contributors table and are pulled into Replicache under
// the "draft_contributors" key, so the byline syncs live across collaborators.
const toggleDraftContributor: Mutation<{
  contributor_did: string;
  selected: boolean;
}> = async (args, ctx) => {
  await ctx.runOnServer(async ({ supabase }) => {
    let { contributor_did } = args;
    let leaflet = ctx.permission_token_id;

    if (!args.selected) {
      await supabase
        .from("leaflet_contributors")
        .delete()
        .eq("leaflet", leaflet)
        .eq("contributor_did", contributor_did);
      return;
    }

    // Adding: the target must be the publication owner or a confirmed contributor.
    let { data: link } = await supabase
      .from("leaflets_in_publications")
      .select("publication, publications(identity_did)")
      .eq("leaflet", leaflet)
      .maybeSingle();
    if (!link?.publication) return;

    let isOwner = contributor_did === link.publications?.identity_did;
    if (!isOwner) {
      let { data: pubContrib } = await supabase
        .from("publication_contributors")
        .select("confirmed")
        .eq("publication_uri", link.publication)
        .eq("contributor_did", contributor_did)
        .maybeSingle();
      if (!pubContrib?.confirmed) return;
    }

    await supabase
      .from("leaflet_contributors")
      .upsert(
        { leaflet, contributor_did },
        { onConflict: "leaflet,contributor_did", ignoreDuplicates: true },
      );
  });
  await ctx.runOnClient(async ({ tx }) => {
    let current = (await tx.get<string[]>("draft_contributors")) ?? [];
    let next = args.selected
      ? current.includes(args.contributor_did)
        ? current
        : [...current, args.contributor_did]
      : current.filter((d) => d !== args.contributor_did);
    await tx.set("draft_contributors", next);
  });
};

const createFootnote: Mutation<{
  footnoteEntityID: string;
  blockID: string;
  permission_set: string;
  // Caller-generated for the same client/server id agreement as commentFactID
  footnoteFactID: string;
  position: string;
}> = async (args, ctx) => {
  await ctx.createEntity({
    entityID: args.footnoteEntityID,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    id: args.footnoteFactID,
    entity: args.blockID,
    attribute: "block/footnote",
    data: {
      type: "ordered-reference",
      value: args.footnoteEntityID,
      position: args.position,
    },
  });
};

const deleteFootnote: Mutation<{
  footnoteEntityID: string;
  blockID: string;
}> = async (args, ctx) => {
  let footnotes = await ctx.scanIndex.eav(args.blockID, "block/footnote");
  let fact = footnotes.find((f) => f.data.value === args.footnoteEntityID);
  // Only the block that owns the footnote may delete the entity. A footnote
  // node can reference an entity another block owns (clipboard HTML pasted
  // before paste minted fresh entities); deleting on its removal would
  // destroy the original footnote's content.
  if (!fact) return;
  await ctx.retractFact(fact.id);
  await ctx.deleteEntity(args.footnoteEntityID);
};

// Footnote nodes and comment marks that move between blocks (split, merge)
// take their owning facts with them: the fact is what lists the annotation on
// the page and what lets its block delete it.
const moveBlockAnnotations: Mutation<{
  entityIDs: string[];
  fromBlock: string;
  toBlock: string;
}> = async (args, ctx) => {
  for (let attribute of ["block/footnote", "block/comment"] as const) {
    let moving = (await ctx.scanIndex.eav(args.fromBlock, attribute))
      .filter((f) => args.entityIDs.includes(f.data.value))
      .toSorted(byPosition);
    if (moving.length === 0) continue;
    let last = (await ctx.scanIndex.eav(args.toBlock, attribute))
      .toSorted(byPosition)
      .at(-1);
    let positions = generateNKeysBetween(
      last?.data.position || null,
      null,
      moving.length,
    );
    for (let [i, fact] of moving.entries()) {
      await ctx.assertFact({
        id: fact.id,
        entity: args.toBlock,
        attribute,
        data: {
          type: "ordered-reference",
          value: fact.data.value,
          position: positions[i],
        },
      });
    }
  }
};

const COLLAPSED_BLOCKS_FACT_NAMESPACE = "5f4bfb95-2a1f-49f4-8f6b-77f0f1a72897";
const toggleCollapsedBlocks: Mutation<{
  collapse?: string[];
  uncollapse?: string[];
}> = async (args, ctx) => {
  await ctx.runOnClient(async () => {
    useUIState.setState((s) => {
      let foldedBlocks = s.foldedBlocks.filter(
        (f) => !args.uncollapse?.includes(f),
      );
      for (let entity of args.collapse ?? [])
        if (!foldedBlocks.includes(entity)) foldedBlocks.push(entity);
      return { foldedBlocks };
    });
  });
  if (!ctx.sessionDid) return;
  let facts = await ctx.scanIndex.eav(ctx.rootEntity, "root/collapsed-blocks");
  let mine = facts.find((f) => f.author_did === ctx.sessionDid);
  let current = new Set(mine?.data.value ?? []);
  for (let entity of args.uncollapse ?? []) current.delete(entity);
  for (let entity of args.collapse ?? []) current.add(entity);
  if (current.size === 0) {
    if (mine) await ctx.retractFact(mine.id);
    return;
  }
  await ctx.assertFact({
    id:
      mine?.id ??
      v5(
        `${ctx.rootEntity}:${ctx.sessionDid}`,
        COLLAPSED_BLOCKS_FACT_NAMESPACE,
      ),
    entity: ctx.rootEntity,
    attribute: "root/collapsed-blocks",
    data: { type: "string-array", value: [...current] },
    author_did: ctx.sessionDid,
  });
};

// A comment and a reply share the same body: an entity holding the YJS
// content plus author/created-at facts, all carrying the author's did so the
// server's authentication gate (sessionDid must match author_did) verifies
// authorship. Content is a base64-encoded YJS update, composed locally and
// only persisted on submit.
async function createAuthoredEntity(
  ctx: MutationContext,
  args: {
    entityID: string;
    permission_set: string;
    authorDid: string;
    createdAt: string;
    content: string;
  },
) {
  await ctx.createEntity({
    entityID: args.entityID,
    permission_set: args.permission_set,
  });
  await ctx.assertFact({
    entity: args.entityID,
    attribute: "block/text",
    data: { type: "text", value: args.content },
    author_did: args.authorDid,
  });
  await ctx.assertFact({
    entity: args.entityID,
    attribute: "comment/author",
    data: { type: "string", value: args.authorDid },
    author_did: args.authorDid,
  });
  await ctx.assertFact({
    entity: args.entityID,
    attribute: "comment/created-at",
    data: { type: "string", value: args.createdAt },
    author_did: args.authorDid,
  });
}

const createEditorComment: Mutation<{
  commentEntityID: string;
  blockID: string;
  cellGeneration?: string;
  permission_set: string;
  // Caller-generated so the client and server mint the same fact id for this
  // cardinality-many fact; undo retracts by id, and a diverged id leaves the
  // fact orphaned on the server to resurrect on the next pull.
  commentFactID: string;
  position: string;
  authorDid: string;
  createdAt: string;
  anchorStart: number;
  anchorEnd: number;
  content: string;
}> = async (args, ctx) => {
  if (args.cellGeneration !== undefined) {
    const [column] = await ctx.scanIndex.eav(args.blockID, "table/cell/column");
    const [generation] = await ctx.scanIndex.eav(
      args.blockID,
      "table/cell/text-generation",
    );
    if (!column || (generation?.data.value ?? "") !== args.cellGeneration)
      return;
  }
  await createAuthoredEntity(ctx, { ...args, entityID: args.commentEntityID });
  await ctx.assertFact({
    id: args.commentFactID,
    entity: args.blockID,
    attribute: "block/comment",
    data: {
      type: "ordered-reference",
      value: args.commentEntityID,
      position: args.position,
    },
  });
  await ctx.assertFact({
    entity: args.commentEntityID,
    attribute: "comment/anchor-start",
    data: { type: "number", value: args.anchorStart },
  });
  await ctx.assertFact({
    entity: args.commentEntityID,
    attribute: "comment/anchor-end",
    data: { type: "number", value: args.anchorEnd },
  });
};

const createEditorCommentReply: Mutation<{
  replyEntityID: string;
  commentEntityID: string;
  permission_set: string;
  // Caller-generated for the same client/server id agreement as commentFactID
  replyFactID: string;
  position: string;
  authorDid: string;
  createdAt: string;
  content: string;
}> = async (args, ctx) => {
  await createAuthoredEntity(ctx, { ...args, entityID: args.replyEntityID });
  await ctx.assertFact({
    id: args.replyFactID,
    entity: args.commentEntityID,
    attribute: "comment/reply",
    data: {
      type: "ordered-reference",
      value: args.replyEntityID,
      position: args.position,
    },
  });
};

const deleteEditorComment: Mutation<{
  commentEntityID: string;
  blockID: string;
}> = async (args, ctx) => {
  // Fired both when a thread is resolved and by the editor's orphan diff when a
  // comment's anchor text is deleted. Deletes the root comment and all replies.
  let comments = await ctx.scanIndex.eav(args.blockID, "block/comment");
  let fact = comments.find((f) => f.data.value === args.commentEntityID);
  // Only the owning block may delete the comment. A split through the anchor
  // leaves marks in a second block that doesn't own it; deleting that text
  // must not destroy a thread still anchored in the first.
  if (!fact) return;
  await deleteEditorCommentThread(args.commentEntityID, fact.id, ctx);
};

async function deleteEditorCommentThread(
  id: string,
  referenceID: string,
  ctx: MutationContext,
) {
  await ctx.retractFact(referenceID);
  let replies = await ctx.scanIndex.eav(id, "comment/reply");
  for (let reply of replies) {
    await ctx.deleteEntity(reply.data.value);
  }
  await ctx.deleteEntity(id);
}

const deleteEditorCommentReply: Mutation<{
  replyEntityID: string;
  commentEntityID: string;
}> = async (args, ctx) => {
  let replies = await ctx.scanIndex.eav(args.commentEntityID, "comment/reply");
  let fact = replies.find((f) => f.data.value === args.replyEntityID);
  if (fact) await ctx.retractFact(fact.id);
  await ctx.deleteEntity(args.replyEntityID);
};

// Replace a comment or reply body in place. Only the original author may
// edit. The new content is a full YJS doc state with no shared history with
// the old one, so we retract the existing block/text and assert the new value
// rather than letting assertFact merge two independent docs together.
const editEditorComment: Mutation<{
  entityID: string;
  authorDid: string;
  content: string;
}> = async (args, ctx) => {
  let author = await ctx.scanIndex.eav(args.entityID, "comment/author");
  if (author[0]?.data.value !== args.authorDid) return;
  let existing = await ctx.scanIndex.eav(args.entityID, "block/text");
  for (let fact of existing) await ctx.retractFact(fact.id);
  await ctx.assertFact({
    entity: args.entityID,
    attribute: "block/text",
    data: { type: "text", value: args.content },
    author_did: args.authorDid,
  });
};

export const mutations = {
  retractAttribute,
  addBlock,
  createTable,
  editTableAxis,
  ensureTableCell,
  pasteTableGrid,
  editTableCellText,
  setTableHeaderRow,
  setTableColumnAlignment,
  addCanvasBlock,
  groupCanvasBlock,
  ungroupCanvasBlock,
  moveCanvasBlockLayer,
  addLastBlock,
  outdentBlock,
  moveBlockUp,
  moveBlockDown,
  addPageLinkBlock,
  addEmbeddedCanvasBlock,
  addPublicationNavPage,
  addPublicationNavLink,
  removePublicationNavEntry,
  moveBlock,
  moveBlocks,
  assertFact,
  retractFact,
  removeBlock,
  deleteEntity,
  moveChildren,
  increaseHeadingLevel,
  archiveDraft,
  toggleTodoState,
  createDraft,
  createQuestionAnswer,
  discardQuestionAnswer,
  restoreQuestionAnswer,
  createEntity,
  addPollOption,
  removePollOption,
  addGalleryImage,
  removeGalleryImage,
  updatePublicationDraft,
  updateLeafletMetadata,
  toggleDraftContributor,
  toggleCollapsedBlocks,
  createFootnote,
  deleteFootnote,
  moveBlockAnnotations,
  createEditorComment,
  createEditorCommentReply,
  deleteEditorComment,
  deleteEditorCommentReply,
  editEditorComment,
};
