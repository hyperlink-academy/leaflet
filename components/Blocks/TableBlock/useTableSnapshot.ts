import { useMemo } from "react";
import { useReplicache } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { loadTableFacts, readTable } from "src/replicache/table";
import { useSubscribe } from "src/replicache/useSubscribe";
import { scanIndex, scanIndexLocal } from "src/replicache/utils";
import type { SyncScan } from "src/replicache/getBlocks";

export type CellSnapshot = {
  id: string;
  text: string | null;
  comments?: string;
};

function snapshot(table: string, scan: SyncScan) {
  const { cell, ...grid } = readTable(table, scan);
  const cells = Object.fromEntries(
    grid.rows.map((row) => [
      row,
      Object.fromEntries(
        grid.columns.flatMap((column): [string, CellSnapshot][] => {
          const id = cell(row, column);
          if (!id) return [];
          return [
            [
              column,
              {
                id,
                text: scan.eav(id, "block/text")[0]?.data.value ?? null,
                comments: scan
                  .eav(id, "block/comment")
                  .map((ref) => ref.data.value)
                  .sort()
                  .join(" "),
              },
            ],
          ];
        }),
      ),
    ]),
  );
  return { ...grid, cells };
}

export function useTableSnapshot(table: string) {
  const { rep, initialFacts } = useReplicache();
  const initial = useMemo(
    () => snapshot(table, scanIndexLocal(initialFacts)),
    [table, initialFacts],
  );
  const live = useSubscribe(
    rep,
    async (tx) => {
      if (!(await tx.get("initialized"))) return null;
      const scan = scanIndex(tx);
      const facts = await loadTableFacts(table, (entity) =>
        scan.eav<Attribute>(entity, "" as Attribute),
      );
      return snapshot(table, scanIndexLocal(facts));
    },
    { default: null, dependencies: [table] },
  );
  return { ...(live ?? initial), loaded: !!live };
}
