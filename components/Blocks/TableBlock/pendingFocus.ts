import { create } from "zustand";
import type { CellCaret } from "./TableCellEditor";

export type PendingTableFocus =
  | { row: string; column: string }
  | { axis: "row" | "column"; entity: string }
  | Extract<CellCaret, { type: "top" | "bottom" }>;

// A table, row or column created by a mutation isn't rendered yet when the
// caller wants the caret in it; the table consumes this once it can.
export const usePendingTableFocus = create<
  Record<string, PendingTableFocus | undefined>
>(() => ({}));

export const focusTableCell = (
  table: string,
  target: PendingTableFocus | undefined,
) => usePendingTableFocus.setState({ [table]: target });
