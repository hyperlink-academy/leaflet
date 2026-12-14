import { v5 } from "uuid";
import { generateNKeysBetween } from "fractional-indexing";
import { toByteArray } from "base64-js";
import { applyUpdate, Doc, XmlElement, XmlText } from "yjs";
import type { FactInput } from "./mutations";
import type { Attribute } from "./attributes";
import type { Fact } from ".";
import type { SyncScan } from "./getBlocks";
import type { DeepReadonly } from "replicache";
import { byPosition } from "./utils";

export const MAX_TABLE_CELLS = 1_000;

export function validTableSize(rows: number, columns: number) {
  return rows > 0 && columns > 0 && rows * columns <= MAX_TABLE_CELLS;
}

export function tableCellHasContent(value?: string | null) {
  if (!value) return false;
  const doc = new Doc();
  try {
    applyUpdate(doc, toByteArray(value));
    return doc
      .getXmlFragment("prosemirror")
      .toArray()
      .some(
        (node) =>
          !(node instanceof XmlElement) ||
          node.nodeName !== "paragraph" ||
          node
            .toArray()
            .some((child) => !(child instanceof XmlText) || child.length > 0),
      );
  } catch {
    return true;
  } finally {
    doc.destroy();
  }
}

// The intersection is deterministic on both Replicache replicas. A missing
// intersection renders empty and can be restored when edited.
export function tableCellID(row: string, column: string) {
  return v5(column, row);
}

// Copies and snapshots can re-key every entity, so the stored column
// reference is authoritative. The derived ID is only used for missing cells.
export function mapTableCells(
  entries: Iterable<{ id: string; data: { value: string } }>,
  getColumn: (cell: string) => string | undefined,
) {
  const cells = new Map<string, string>();
  for (const entry of [...entries].toSorted((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const cell = entry.data.value;
    const column = getColumn(cell);
    if (column && !cells.has(column)) cells.set(column, cell);
  }
  return cells;
}

export function readTable(table: string, scan: SyncScan) {
  const first = <A extends Attribute>(entity: string, attribute: A) =>
    scan.eav(entity, attribute)[0]?.data;
  const rows = scan
    .eav(table, "table/row")
    .toSorted(byPosition)
    .map((f) => f.data.value);
  const columns = scan
    .eav(table, "table/column")
    .toSorted(byPosition)
    .map((f) => f.data.value);
  const cells = new Map(
    rows.map((row) => [
      row,
      mapTableCells(
        scan.eav(row, "table/row/cell"),
        (cell) => first(cell, "table/cell/column")?.value,
      ),
    ]),
  );
  return {
    rows,
    columns,
    cell: (row: string, column: string) => cells.get(row)?.get(column),
    header: !!rows[0] && first(table, "table/header-row")?.value !== false,
    striped: first(table, "table/style")?.value === "striped",
    borders: first(table, "table/borders")?.value !== false,
    alignments: columns.map(
      (column) => first(column, "table/column/alignment")?.value ?? "left",
    ),
  };
}

// Every fact readTable can reach, read entity by entity, for callers holding
// an async transaction rather than a synchronous fact source.
export async function loadTableFacts(
  table: string,
  read: (entity: string) => Promise<readonly DeepReadonly<Fact<Attribute>>[]>,
) {
  const root = await read(table);
  const axes = (
    await Promise.all(
      root.flatMap((f) =>
        f.attribute === "table/row" || f.attribute === "table/column"
          ? [read((f as Fact<"table/row">).data.value)]
          : [],
      ),
    )
  ).flat();
  const cells = (
    await Promise.all(
      axes.flatMap((f) =>
        f.attribute === "table/row/cell"
          ? [read((f as Fact<"table/row/cell">).data.value)]
          : [],
      ),
    )
  ).flat();
  return [...root, ...axes, ...cells];
}

export type TableAxisInput = { entityID: string; factID: string };
export type TableGraphInput = {
  table: string;
  rows: TableAxisInput[];
  columns: TableAxisInput[];
  header?: boolean;
  style?: "default" | "striped";
  borders?: boolean;
  alignments?: ("left" | "center" | "right")[];
  values?: string[][];
};

export function tableCellFacts(row: string, column: string) {
  const cell = tableCellID(row, column);
  const reference = v5("row-reference", cell);
  const facts = [
    {
      id: reference,
      entity: row,
      attribute: "table/row/cell",
      data: { type: "reference", value: cell },
    },
    {
      entity: cell,
      attribute: "table/cell/column",
      data: { type: "reference", value: column },
    },
  ] satisfies FactInput[];
  return { cell, reference, facts };
}

export function buildTableGraph(input: TableGraphInput) {
  const { table, rows, columns } = input;
  const entities: string[] = [];
  const facts: FactInput[] = [];
  if (input.header === false)
    facts.push({
      entity: table,
      attribute: "table/header-row",
      data: { type: "boolean", value: false },
    });
  if (input.style === "striped")
    facts.push({
      entity: table,
      attribute: "table/style",
      data: { type: "table-style-union", value: "striped" },
    });
  if (input.borders === false)
    facts.push({
      entity: table,
      attribute: "table/borders",
      data: { type: "boolean", value: false },
    });
  const columnPositions = generateNKeysBetween(null, null, columns.length);
  for (const [i, { entityID, factID }] of columns.entries()) {
    entities.push(entityID);
    facts.push({
      id: factID,
      entity: table,
      attribute: "table/column",
      data: {
        type: "ordered-reference",
        position: columnPositions[i],
        value: entityID,
      },
    });
    const alignment = input.alignments?.[i];
    if (alignment === "center" || alignment === "right")
      facts.push({
        entity: entityID,
        attribute: "table/column/alignment",
        data: { type: "text-alignment-type-union", value: alignment },
      });
  }
  const rowPositions = generateNKeysBetween(null, null, rows.length);
  for (const [i, { entityID, factID }] of rows.entries()) {
    entities.push(entityID);
    facts.push({
      id: factID,
      entity: table,
      attribute: "table/row",
      data: {
        type: "ordered-reference",
        position: rowPositions[i],
        value: entityID,
      },
    });
    for (const [j, column] of columns.entries()) {
      const { cell, facts: cellFacts } = tableCellFacts(
        entityID,
        column.entityID,
      );
      entities.push(cell);
      facts.push(...cellFacts);
      const value = input.values?.[i]?.[j];
      if (value)
        facts.push({
          entity: cell,
          attribute: "block/text",
          data: { type: "text", value },
        });
    }
  }
  return { entities, facts };
}
