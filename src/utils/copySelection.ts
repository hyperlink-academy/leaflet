import { getBlocksAsHTML } from "src/utils/getBlocksAsHTML";
import { writeSelectionClipboard } from "./writeSelectionClipboard";
import { Replicache } from "replicache";
import type { ReplicacheMutators } from "src/replicache";
import { Block } from "components/Blocks/Block";
import { flushPendingTextWrites } from "components/Blocks/TextBlock/useCollabText";

export async function copySelection(
  rep: Replicache<ReplicacheMutators>,
  sortedSelection: Block[],
) {
  // Start the clipboard write during the user gesture. Safari can reject it
  // after a Replicache read even if the handler started from a click.
  const html = flushPendingTextWrites()
    .then(() => getBlocksAsHTML(rep, sortedSelection))
    .then((parts) => parts.join("\n"));
  await writeSelectionClipboard(
    html,
    sortedSelection.length === 1 && sortedSelection[0].type === "table",
  );
}
