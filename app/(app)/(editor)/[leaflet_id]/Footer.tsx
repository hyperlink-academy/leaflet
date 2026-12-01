"use client";
import { useUIState } from "src/useUIState";
import { useEditorStates } from "src/state/useEditorState";
import { pageOfParent } from "src/utils/blockGroups";
import { FooterLayout } from "components/ActionBar/Footer";
import { Media } from "components/Media";
import { ThemePopover } from "components/ThemeManager/ThemeSetter";
import { Toolbar } from "components/Toolbar";
import { FootnoteToolbar } from "components/Toolbar/FootnoteToolbarWrapper";
import { ShareOptions } from "app/(app)/(editor)/[leaflet_id]/actions/ShareOptions";
import {
  AddToHomeButton,
  HomeButton,
} from "app/(app)/(editor)/[leaflet_id]/actions/HomeButton";
import { PublishButton } from "./actions/PublishButton";
import { useEntitySetContext } from "components/EntitySetProvider";
import { Watermark } from "components/Watermark";
import { BackToPubButton } from "./actions/BackToPubButton";
import { useLeafletPublicationData } from "components/PageSWRDataProvider";
import { useIdentityData } from "components/IdentityProvider";
import { useEntity, useReplicache } from "src/replicache";
import { PostSettings } from "components/PostSettings";
import { VersionHistory } from "./actions/VersionHistory";
import useSWR from "swr";
import { getHomeDocs } from "src/utils/homeDocsStorage";
import { useAddToHomeParam } from "./AddToHomeEffect";

export function hasBlockToolbar(blockType: string | null | undefined) {
  return (
    blockType === "text" ||
    blockType === "heading" ||
    blockType === "blockquote" ||
    blockType === "datetime" ||
    blockType === "image"
  );
}
export function LeafletFooter(props: { entityID: string }) {
  let focusedBlock = useUIState((s) => s.focusedEntity);
  let entity_set = useEntitySetContext();
  let { identity } = useIdentityData();
  let { permission_token } = useReplicache();
  let { data: pub } = useLeafletPublicationData();
  let { data: localLeaflets } = useSWR("leaflets", () => getHomeDocs(), {
    fallbackData: [],
  });
  let blockType = useEntity(focusedBlock?.entityID || null, "block/type")?.data
    .value;
  let addingToHome = useAddToHomeParam();
  const editingTable = useEditorStates(
    (s) =>
      blockType === "table" &&
      !!focusedBlock &&
      !!s.editorStates[focusedBlock.entityID]?.view,
  );
  let isOnHome =
    addingToHome ||
    (identity
      ? !!identity.permission_token_on_homepage.find(
          (pth) => pth.permission_tokens.id === permission_token.id,
        )
      : !!localLeaflets.find((f) => f.token.id === permission_token.id));
  let isOwnerOfPub =
    !!pub?.publications &&
    !!identity?.atp_did &&
    pub.publications.identity_did === identity.atp_did;
  let isContributorToPub =
    !!pub?.publications &&
    !!identity?.atp_did &&
    !!pub.publications.publication_contributors?.some(
      (c) => c.contributor_did === identity.atp_did && c.confirmed,
    );
  let canManagePubDraft = isOwnerOfPub || isContributorToPub;

  return (
    <Media
      mobile
      className="mobileLeafletFooter w-full z-10 touch-none -mt-[54px]"
    >
      {focusedBlock &&
      focusedBlock.entityType == "block" &&
      hasBlockToolbar(blockType) &&
      entity_set.permissions.write ? (
        <FooterLayout
          onMouseDown={(e) => {
            if (e.currentTarget === e.target) e.preventDefault();
          }}
        >
          <Toolbar
            pageID={focusedBlock.parent}
            blockID={focusedBlock.entityID}
            blockType={blockType}
          />
        </FooterLayout>
      ) : focusedBlock &&
        (focusedBlock.entityType === "footnote" ||
          (focusedBlock.entityType === "block" && editingTable)) &&
        entity_set.permissions.write ? (
        <FooterLayout
          onMouseDown={(e) => {
            if (e.currentTarget === e.target) e.preventDefault();
          }}
        >
          <FootnoteToolbar
            allowComments={editingTable}
            pageID={
              editingTable
                ? pageOfParent(focusedBlock.parent)
                : focusedBlock.parent
            }
          />
        </FooterLayout>
      ) : entity_set.permissions.write ? (
        <FooterLayout>
          {canManagePubDraft && pub?.publications ? (
            <BackToPubButton publication={pub.publications} />
          ) : (
            <HomeButton />
          )}

          <div className="mobileLeafletActions flex gap-2 shrink-0">
            {canManagePubDraft || isOnHome ? (
              <PublishButton entityID={props.entityID} />
            ) : (
              <AddToHomeButton primary />
            )}

            <ShareOptions />
            <PostSettings />
            <VersionHistory />
            <ThemePopover entityID={props.entityID} />
          </div>
        </FooterLayout>
      ) : (
        <div className="pb-2 px-2 z-10 flex justify-end">
          <Watermark mobile />
        </div>
      )}
    </Media>
  );
}
