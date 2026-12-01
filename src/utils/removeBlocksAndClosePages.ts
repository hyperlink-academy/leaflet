import type { Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import { scanIndex } from "src/replicache/utils";
import { useUIState } from "src/useUIState";

export async function removeBlocksAndClosePages(
  rep: Pick<Replicache<ReplicacheMutators>, "query" | "mutate">,
  blocks: { blockEntity: string; parent?: string }[],
) {
  const pages = await rep.query(async (tx) => {
    const scan = scanIndex(tx);
    const visited = new Set<string>();
    const linkedPages = new Set<string>();
    async function collect(entity: string, walkChildren = false) {
      if (visited.has(entity)) return;
      visited.add(entity);
      const [type] = await scan.eav(entity, "block/type");
      if (
        type?.data.value === "card" ||
        type?.data.value === "embedded-canvas"
      ) {
        const [page] = await scan.eav(entity, "block/card");
        if (page) linkedPages.add(page.data.value);
      } else if (type?.data.value === "mailbox") {
        const [archive] = await scan.eav(entity, "mailbox/archive");
        const [draft] = await scan.eav(entity, "mailbox/draft");
        if (archive) linkedPages.add(archive.data.value);
        if (draft) linkedPages.add(draft.data.value);
      }
      if (walkChildren || type?.data.value === "group") {
        for (const child of await scan.eav(entity, "card/block"))
          await collect(child.data.value, true);
      }
    }
    for (const block of blocks) await collect(block.blockEntity);
    return [...linkedPages];
  });
  await rep.mutate.removeBlock(blocks);
  if (pages.length) useUIState.getState().closePage(pages);
}
