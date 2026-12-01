import { useCallback } from "react";
import { useToaster } from "components/Toast";
import type { BlockType } from "src/utils/paste/htmlToBlocks";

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
    (skipped: BlockType[]) => {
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
