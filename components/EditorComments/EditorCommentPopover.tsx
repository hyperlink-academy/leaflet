"use client";

import { useCallback, useEffect, useMemo } from "react";
import { create } from "zustand";
import { AnchoredPopover } from "components/AnchoredPopover";
import { useEntity } from "src/replicache";
import { useRecordFromDid } from "src/utils/useRecordFromDid";
import { Avatar } from "components/Avatar";
import { useEditorCommentContext } from "./EditorCommentContext";
import { useEditorCommentSheetStore } from "./editorCommentStores";
import { getEditorCommentPlaintext } from "./getEditorCommentQuote";
import { CommentTiny } from "components/Icons/CommentTiny";

type EditorCommentPopoverState = {
  // An anchor span can carry several comment IDs where comments overlap; the
  // popover shows the first one that still exists
  commentIDs: string[] | null;
  anchorElement: HTMLElement | null;
  anchorScope: HTMLElement | null;
  pageID: string | null;
  open: (commentIDs: string[], anchor: HTMLElement, pageID: string) => void;
  close: () => void;
};

export const useEditorCommentPopoverStore = create<EditorCommentPopoverState>(
  (set) => ({
    commentIDs: null,
    anchorElement: null,
    anchorScope: null,
    pageID: null,
    open: (commentIDs, anchor, pageID) =>
      set({
        commentIDs,
        anchorElement: anchor,
        anchorScope: anchor.closest(
          "pre[data-entityid], [data-table-block], .pageScrollWrapper",
        ),
        pageID,
      }),
    close: () =>
      set({
        commentIDs: null,
        anchorElement: null,
        anchorScope: null,
        pageID: null,
      }),
  }),
);

// On mobile, tapping a commented range shows this popover (like the link
// popover) with an excerpt of the comment and a button that opens the full
// thread in the slide-in sheet.
export function EditorCommentPopover() {
  let {
    commentIDs,
    anchorElement,
    anchorScope,
    pageID: openedFromPage,
    close,
  } = useEditorCommentPopoverStore();
  let { pageID, comments } = useEditorCommentContext();

  let comment = commentIDs
    ? comments.find((c) => commentIDs.includes(c.commentEntityID))
    : undefined;
  let isOpen = !!comment && !!anchorElement && openedFromPage === pageID;

  let content = useEntity(comment?.commentEntityID ?? null, "block/text");
  let replies = useEntity(comment?.commentEntityID ?? null, "comment/reply");
  let author = useEntity(comment?.commentEntityID ?? null, "comment/author");
  let { data: profile } = useRecordFromDid(author?.data.value);
  let excerpt = useMemo(
    () => getEditorCommentPlaintext(content?.data.value),
    [content?.data.value],
  );

  const getAnchor = useCallback(() => {
    if (anchorElement?.isConnected) return anchorElement;
    return (
      anchorScope?.querySelector<HTMLElement>(
        `.comment-anchor[data-comment-id~="${CSS.escape(commentIDs?.[0] ?? "")}"]`,
      ) ?? null
    );
  }, [anchorElement, anchorScope, commentIDs]);

  useEffect(() => {
    if (!isOpen || !anchorScope) return;
    const observer = new MutationObserver(() => {
      if (!getAnchor()) close();
    });
    observer.observe(anchorScope, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [isOpen, anchorScope, getAnchor, close]);

  if (!comment) return null;
  let commentEntityID = comment.commentEntityID;

  return (
    <AnchoredPopover
      open={isOpen}
      anchorElement={anchorElement}
      onClose={close}
      getAnchor={getAnchor}
      dismissOnScroll={false}
      dismissOnFocusOutside={false}
      className="editor-comment-popover "
    >
      <button
        className="flex items-center gap-2 px-2 py-1.5 w-full text-left"
        title={replies.length > 0 ? "Open thread" : "Open comment"}
        onClick={() => {
          useEditorCommentSheetStore
            .getState()
            .openSheet(pageID, commentEntityID);
          close();
        }}
      >
        <div className="shrink-0">
          <Avatar
            src={profile?.avatar}
            displayName={profile?.displayName || profile?.handle}
            size="small"
          />
        </div>
        <div className="grow min-w-0 text-sm text-secondary whitespace-nowrap overflow-hidden truncate">
          {excerpt}
        </div>

        <div className="shrink-0 text-accent-contrast flex flex-row text-sm items-center gap-0.5">
          {replies.length > 0 && replies.length + 1}
          <CommentTiny />
        </div>
      </button>
    </AnchoredPopover>
  );
}
