import { useCallback } from "react";
import { useToaster } from "components/Toast";
import { MAX_TABLE_CELLS } from "src/replicache/table";
import type { BlockType, BuildResult } from "src/utils/paste/htmlToBlocks";

const blockNames: Partial<Record<BlockType, string>> = {
  "members-only-delimiter": "Paywall",
  "post-header": "Post Title",
  "posts-list": "Post List",
  "recommended-pubs": "Recommended Publications",
  signup: "Subscribe Form",
  group: "Group",
  reply: "Replies",
  questions: "Questions",
};

export function usePasteNotice() {
  const toast = useToaster();
  return useCallback(
    ({
      skipped,
      tableTooLarge,
    }: Pick<BuildResult, "skipped" | "tableTooLarge">) => {
      if (tableTooLarge) {
        toast({
          type: "error",
          content: `Tables can have up to ${MAX_TABLE_CELLS.toLocaleString()} cells.`,
        });
        return;
      }
      if (skipped.length === 0) return;
      const names = [...new Set(skipped)].map(
        (type) => blockNames[type] ?? type.replaceAll("-", " "),
      );
      toast({
        type: "info",
        content: `Couldn’t paste here: ${names.join(", ")}.`,
      });
    },
    [toast],
  );
}
