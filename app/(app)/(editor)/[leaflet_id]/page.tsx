import { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import * as Y from "yjs";
import * as base64 from "base64-js";

import type { Fact } from "src/replicache";
import type { Attribute } from "src/replicache/attributes";
import { YJSFragmentToString } from "src/utils/yjsFragmentToString";
import { Leaflet } from "./Leaflet";
import { scanIndexLocal } from "src/replicache/utils";
import { getPageReadingOrder } from "src/replicache/getBlocks";

import {
  PageSWRDataProvider,
  type EditorBlockData,
} from "components/PageSWRDataProvider";
import { getPollData } from "actions/pollActions";
import { supabaseServerClient } from "supabase/serverClient";
import {
  get_leaflet_data,
  type GetLeafletDataReturnType,
} from "app/api/rpc/[command]/get_leaflet_data";
import { getSessionDid } from "src/identityPayload";
import {
  getPublicationMetadataFromLeafletData,
  leafletReplyTargetsFor,
} from "src/utils/getPublicationMetadataFromLeafletData";
import { FontLoader, extractFontsFromFacts } from "components/FontLoader";
import { normalizeDocumentRecord } from "src/utils/normalizeRecords";
import { documentHasBlock } from "src/utils/documentHasBlock";
import { ids } from "lexicons/api/lexicons";
import { loadDocumentQuestions } from "src/documentQuestions";
import { loadDocumentReplies, loadReplyTargets } from "src/documentReplies";

export const preferredRegion = ["sfo1"];
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

type Props = {
  // this is now a token id not leaflet! Should probs rename
  params: Promise<{ leaflet_id: string }>;
};

// The page and its generateMetadata both need the token and the whole fact set;
// these are the two heaviest queries in the app, so they run once per request.
const getLeafletData = cache((token_id: string) =>
  get_leaflet_data.handler({ token_id }, { supabase: supabaseServerClient }),
);
const getInitialFacts = cache(async (root: string) => {
  let { data } = await supabaseServerClient.rpc("get_facts", { root });
  return (data as unknown as Fact<Attribute>[]) || [];
});

// Questions and replies only exist once the published document carries
// their block, which is also what the blocks check before showing them.
async function getEditorBlockData(
  data: NonNullable<GetLeafletDataReturnType["result"]["data"]>,
  viewer: string | null,
): Promise<EditorBlockData> {
  let pub = getPublicationMetadataFromLeafletData(data);
  let uri = pub?.documents?.uri;
  let document = normalizeDocumentRecord(pub?.documents?.data);
  if (!uri || !document) return {};
  let [questions, replies] = await Promise.all([
    documentHasBlock(document, ids.PubLeafletBlocksQuestions)
      ? loadDocumentQuestions(uri, viewer)
      : undefined,
    documentHasBlock(document, ids.PubLeafletBlocksReply)
      ? loadDocumentReplies(uri, viewer)
      : undefined,
  ]);
  return { questions, replies };
}

export default async function LeafletPage(props: Props) {
  let { result: res } = await getLeafletData((await props.params).leaflet_id);
  let rootEntity = res.data?.root_entity;
  if (!rootEntity || !res.data || res.data.blocked_by_admin) notFound();

  let token = res.data;
  let viewer = getSessionDid();
  let [initialFacts, poll_data, viewerDid, block_data, reply_targets] =
    await Promise.all([
      getInitialFacts(rootEntity),
      getPollData(token.permission_token_rights.map((ptr) => ptr.entity_set)),
      viewer,
      viewer.then((did) => getEditorBlockData(token, did)),
      loadReplyTargets(leafletReplyTargetsFor(token), viewer),
    ]);

  // Extract font settings from facts for server-side font loading
  const { headingFontId, bodyFontId } = extractFontsFromFacts(
    initialFacts as any,
    rootEntity,
  );

  return (
    <>
      {/* Server-side font loading with preload and @font-face */}
      <FontLoader headingFontId={headingFontId} bodyFontId={bodyFontId} />
      <PageSWRDataProvider
        poll_data={poll_data}
        leaflet_id={res.data.id}
        leaflet_data={res}
        reply_targets={reply_targets}
        block_data={block_data}
      >
        <Leaflet
          initialFacts={initialFacts}
          viewerDid={viewerDid}
          leaflet_id={rootEntity}
          token={res.data}
          initialHeadingFontId={headingFontId}
          initialBodyFontId={bodyFontId}
        />
      </PageSWRDataProvider>
    </>
  );
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  let { result: res } = await getLeafletData((await props.params).leaflet_id);
  let rootEntity = res.data?.root_entity;
  if (!rootEntity || !res.data || res.data.blocked_by_admin)
    return { title: "Leaflet not found" };
  // Edit links grant write access to whoever has the URL, so keep them out of
  // search results; read-only share links stay indexable.
  let robots = res.data.permission_token_rights.some((r) => r.write)
    ? { index: false, follow: false }
    : undefined;
  let publication_data = getPublicationMetadataFromLeafletData(res.data);
  if (publication_data) {
    return {
      title: publication_data.title || "Untitled",
      description: publication_data.description,
      robots,
    };
  }
  let initialFacts = await getInitialFacts(rootEntity);
  let scan = scanIndexLocal(initialFacts);
  let firstPage =
    scan.eav(rootEntity, "root/page")[0]?.data.value || rootEntity;
  let [firstBlock, secondBlock] = getPageReadingOrder(scan, firstPage).filter(
    (b) => b.type === "text" || b.type === "heading",
  );
  let metadata: Metadata = {
    title: "Untitled Leaflet",
    description: " ",
    robots,
  };

  let titleFact = initialFacts.find(
    (f) => f.entity === firstBlock?.entityID && f.attribute === "block/text",
  ) as Fact<"block/text"> | undefined;
  if (titleFact) {
    let doc = new Y.Doc();
    const update = base64.toByteArray(titleFact.data.value);
    Y.applyUpdate(doc, update);
    let nodes = doc.getXmlElement("prosemirror").toArray();
    metadata.title = YJSFragmentToString(nodes[0]);
  }

  let descriptionFact = initialFacts.find(
    (f) => f.entity === secondBlock?.entityID && f.attribute === "block/text",
  ) as Fact<"block/text"> | undefined;
  if (descriptionFact) {
    let doc = new Y.Doc();
    const update = base64.toByteArray(descriptionFact.data.value);
    Y.applyUpdate(doc, update);
    let nodes = doc.getXmlElement("prosemirror").toArray();
    metadata.description = YJSFragmentToString(nodes[0]);
  }

  return metadata;
}
