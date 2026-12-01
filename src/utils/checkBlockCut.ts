import type { ReadTransaction, Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import type { Block } from "components/Blocks/Block";
import { scanIndex } from "src/replicache/utils";
import { removeBlocksAndClosePages } from "./removeBlocksAndClosePages";

const copyOnlyTypes = new Set<Block["type"]>([
  "poll",
  "reply",
  "questions",
  "mailbox",
  "rsvp",
]);

// Cmd-X uses the copy payload, which creates new identities on paste.
// Follow the same owned block hierarchy that the clipboard can export.
export async function containsCopyOnlyBlock(
  tx: ReadTransaction,
  blocks: Block[],
) {
  const scan = scanIndex(tx);
  const seen = new Set<string>();
  async function check(
    entity: string,
    knownType?: Block["type"],
  ): Promise<boolean> {
    if (seen.has(entity)) return false;
    seen.add(entity);
    const type =
      knownType ?? (await scan.eav(entity, "block/type"))[0]?.data.value;
    if (type && copyOnlyTypes.has(type)) return true;
    const children = (
      await Promise.all([
        scan.eav(entity, "card/block"),
        scan.eav(entity, "canvas/block"),
        scan.eav(entity, "block/card"),
      ])
    ).flat();
    for (const child of children)
      if (await check(child.data.value)) return true;
    return false;
  }
  for (const block of blocks)
    if (await check(block.entityID, block.type)) return true;
  return false;
}

/** The caller owns the undo group and focus. Keep the exact clipboard selection
 * for removal, even if focus changes while writing the clipboard. */
export async function cutBlockSelection(
  rep: Pick<Replicache<ReplicacheMutators>, "query" | "mutate">,
  blocks: Block[],
  writeClipboard: () => Promise<void>,
) {
  if (await rep.query((tx) => containsCopyOnlyBlock(tx, blocks))) return false;
  await writeClipboard();
  await removeBlocksAndClosePages(
    rep,
    blocks.map((block) => ({
      blockEntity: block.entityID,
      parent: block.parent,
    })),
  );
  return true;
}
