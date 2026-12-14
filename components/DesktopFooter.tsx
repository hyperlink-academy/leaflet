"use client";
import { useUIState } from "src/useUIState";
import { pageOfParent } from "src/utils/blockGroups";
import { Media } from "./Media";
import { Toolbar } from "./Toolbar";
import { FootnoteToolbar } from "./Toolbar/FootnoteToolbarWrapper";
import { useEntitySetContext } from "./EntitySetProvider";
import { focusBlock } from "src/utils/focusBlock";
import { hasBlockToolbar } from "app/(app)/(editor)/[leaflet_id]/Footer";
import { useEntity } from "src/replicache";
import { useEditorStates } from "src/state/useEditorState";

export function DesktopPageFooter(props: { pageID: string }) {
  let focusedEntity = useUIState((s) => s.focusedEntity);
  let focusedBlockParentID =
    focusedEntity?.entityType === "page"
      ? focusedEntity.entityID
      : focusedEntity?.parent;
  let entity_set = useEntitySetContext();

  let blockType = useEntity(focusedEntity?.entityID || null, "block/type")?.data
    .value;

  let isFootnoteFocused =
    focusedEntity?.entityType === "footnote" &&
    focusedEntity.parent === props.pageID;
  const editingTable =
    useEditorStates(
      (s) =>
        blockType === "table" &&
        !!focusedEntity &&
        !!s.editorStates[focusedEntity.entityID]?.view,
    ) && pageOfParent(focusedBlockParentID) === props.pageID;

  return (
    <Media
      mobile={false}
      className="desktopPageFooter absolute bottom-[40px] left-0 right-0 z-10 pointer-events-none"
    >
      {focusedEntity &&
        focusedEntity.entityType === "block" &&
        hasBlockToolbar(blockType) &&
        entity_set.permissions.write &&
        pageOfParent(focusedBlockParentID) === props.pageID && (
          <div
            className="pointer-events-auto w-fit mx-auto py-1 px-3 h-9 bg-bg-page border border-border rounded-full shadow-sm"
            onMouseDown={(e) => {
              if (e.currentTarget === e.target) e.preventDefault();
            }}
          >
            <Toolbar
              blockType={blockType}
              pageID={focusedEntity.parent}
              blockID={focusedEntity.entityID}
            />
          </div>
        )}
      {(isFootnoteFocused || editingTable) && entity_set.permissions.write && (
        <div
          className="pointer-events-auto w-fit mx-auto py-1 px-3 h-9 bg-bg-page border border-border rounded-full shadow-sm"
          onMouseDown={(e) => {
            if (e.currentTarget === e.target) e.preventDefault();
          }}
        >
          <FootnoteToolbar pageID={props.pageID} allowComments={editingTable} />
        </div>
      )}
    </Media>
  );
}
