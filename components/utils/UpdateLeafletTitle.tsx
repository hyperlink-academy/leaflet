"use client";

import { useEffect, useRef, useState } from "react";
import { usePageReadingOrder } from "src/hooks/queries/useBlocks";
import { useEntity, useReplicache } from "src/replicache";
import * as Y from "yjs";
import * as base64 from "base64-js";
import { YJSFragmentToString } from "src/utils/yjsFragmentToString";
import { useSearchParams } from "next/navigation";
import { stripParamsInPlace } from "src/utils/replaceWithoutParams";
import { focusBlock } from "src/utils/focusBlock";
import { useIsMobile } from "src/hooks/isMobile";
import { useLeafletPublicationData } from "components/PageSWRDataProvider";
import { useDebouncedEffect } from "src/hooks/useDebouncedEffect";

export function UpdateLeafletTitle(props: { entityID: string }) {
  let { data: pub } = useLeafletPublicationData();
  let firstPage = useEntity(props.entityID, "root/page")[0];
  let entityID = firstPage?.data.value || props.entityID;

  let firstBlock = usePageReadingOrder(entityID).find(
    (b) => b.type === "text" || b.type === "heading",
  );
  let title = usePageTitle(entityID, firstBlock?.entityID ?? null);
  let { rep, permission_token } = useReplicache();
  let hasWrite = permission_token?.permission_token_rights?.some(
    (r) => r.write,
  );
  let lastSentTitleRef = useRef<string | null>(null);
  useDebouncedEffect(
    () => {
      if (!rep || !hasWrite || !title) return;
      if (lastSentTitleRef.current === title) return;
      lastSentTitleRef.current = title;
      rep.mutate.updateLeafletMetadata({ title });
    },
    500,
    [rep, hasWrite, title],
  );
  useEffect(() => {
    if (pub?.title) {
      document.title = pub.title;
      return;
    }
    if (title) {
      document.title = title;
    }
  }, [title, pub]);
  let params = useSearchParams();
  let focusFirstBlock = params.has("focusFirstBlock");
  let isMobile = useIsMobile();
  let focusedFirstBlock = useRef(false);
  useEffect(() => {
    if (isMobile || focusedFirstBlock.current) return;
    if (!firstBlock || !focusFirstBlock) return;
    focusedFirstBlock.current = true;

    stripParamsInPlace(["focusFirstBlock"]);
    setTimeout(() => {
      focusBlock(firstBlock, { type: "start" });
    }, 100);
  }, [focusFirstBlock, firstBlock, isMobile]);

  return null;
}

const usePageTitle = (entityID: string, firstBlockEntity: string | null) => {
  let [title, setTitle] = useState("");
  let content = useEntity(firstBlockEntity, "block/text");
  useEffect(() => {
    if (content) {
      let doc = new Y.Doc();
      const update = base64.toByteArray(content.data.value);
      Y.applyUpdate(doc, update);
      let nodes = doc.getXmlElement("prosemirror").toArray();
      setTitle(YJSFragmentToString(nodes[0]) || "Untitled Leaflet");
    }
  }, [content]);
  return title;
};
