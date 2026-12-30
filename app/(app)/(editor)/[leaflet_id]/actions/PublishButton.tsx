"use client";
import { publishToPublication } from "actions/publishToPublication";
import { getDocumentURL } from "src/utils/getPublicationURL";
import { ActionButton } from "components/ActionBar/ActionButton";
import {
  PubIcon,
  PubListEmptyContent,
  PubListEmptyIllo,
} from "components/ActionBar/Publications";
import { ButtonPrimary, ButtonTertiary } from "components/Buttons";
import { AddSmall } from "components/Icons/AddSmall";
import { LooseLeafSmall } from "components/Icons/LooseleafSmall";
import { PublishSmall } from "components/Icons/PublishSmall";
import { BlockMailboxSmall } from "components/Icons/BlockMailboxSmall";
import { useIdentityData } from "components/IdentityProvider";
import { InputWithLabel } from "components/Input";
import { Menu, MenuItem } from "components/Menu";
import {
  useLeafletDomains,
  useLeafletPublicationData,
} from "components/PageSWRDataProvider";
import { Popover } from "components/Popover";
import { SpeedyLink } from "components/SpeedyLink";
import { useToaster } from "components/Toast";
import { DotLoader } from "components/utils/DotLoader";
import { normalizePublicationRecord } from "src/utils/normalizeRecords";
import { blobRefToSrc } from "src/utils/blobRefToSrc";
import { AtUri } from "@atproto/syntax";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useState, useMemo, useEffect } from "react";
import { useIsMobile } from "src/hooks/isMobile";
import { useReplicache, useEntity } from "src/replicache";
import { useSubscribe } from "src/replicache/useSubscribe";
import { Json } from "supabase/database.types";
import { usePageReadingOrder } from "src/hooks/queries/useBlocks";
import * as Y from "yjs";
import * as base64 from "base64-js";
import { YJSFragmentToString } from "src/utils/yjsFragmentToString";
import { moveLeafletToPublication } from "actions/publications/moveLeafletToPublication";
import { addPostHeaderBlock } from "src/utils/addPostHeaderBlock";
import { useEntitySetContext } from "components/EntitySetProvider";
import { AddTiny } from "components/Icons/AddTiny";
import { OAuthErrorMessage, isOAuthSessionError } from "components/OAuthError";
import { useLocalPublishedAt } from "components/Pages/Backdater";
import { LoginModal } from "components/LoginButton";

export const PublishButton = (props: { entityID: string }) => {
  let { data: pub } = useLeafletPublicationData();
  let { identity } = useIdentityData();
  let params = useParams();
  let router = useRouter();

  if (!pub) return <PublishToPublicationButton entityID={props.entityID} />;

  // Once a leaflet lives in a publication, only the publication owner or a
  // confirmed contributor may publish/update it — others viewing the draft
  // shouldn't see the button at all.
  let publication = pub.publications;
  if (publication) {
    let isOwnerOrContributor =
      !!identity?.atp_did &&
      (identity.atp_did === publication.identity_did ||
        !!publication.publication_contributors?.some(
          (c) => c.contributor_did === identity.atp_did && c.confirmed,
        ));
    if (!isOwnerOrContributor) return null;
  }

  if (pub.email_only)
    return (
      <ActionButton
        primary
        labelOnMobile
        className="sm:w-full! w-fit!"
        icon={<BlockMailboxSmall className="shrink-0" />}
        label={"Send Email"}
        onClick={() => {
          router.push(`/${params.leaflet_id}/email`);
        }}
      />
    );

  if (!pub?.doc)
    return (
      <ActionButton
        primary
        labelOnMobile
        className="sm:w-full! w-fit!"
        icon={<PublishSmall className="shrink-0" />}
        label={"Publish!"}
        onClick={() => {
          router.push(`/${params.leaflet_id}/publish`);
        }}
      />
    );

  return <UpdateButton />;
};

const UpdateButton = () => {
  let [isLoading, setIsLoading] = useState(false);
  let { data: pub, mutate, normalizedDocument } = useLeafletPublicationData();
  let { permission_token, rootEntity, rep } = useReplicache();
  let { identity } = useIdentityData();
  let toaster = useToaster();

  // Get title and description from Replicache state (same as draft editor)
  // This ensures we use the latest edited values, not stale cached data
  let replicacheTitle = useSubscribe(rep, (tx) =>
    tx.get<string>("publication_title"),
  );
  let replicacheDescription = useSubscribe(rep, (tx) =>
    tx.get<string>("publication_description"),
  );

  // Use Replicache state if available, otherwise fall back to pub data
  const currentTitle =
    typeof replicacheTitle === "string" ? replicacheTitle : pub?.title || "";
  const currentDescription =
    typeof replicacheDescription === "string"
      ? replicacheDescription
      : pub?.description || "";

  // Get tags from Replicache state (same as draft editor)
  // Fall back to normalized document tags if Replicache hasn't pulled yet
  let tags = useSubscribe(rep, (tx) => tx.get<string[]>("publication_tags"));
  const currentTags = Array.isArray(tags)
    ? tags
    : normalizedDocument?.tags ?? [];

  // Get post preferences from Replicache state
  let postPreferences = useSubscribe(rep, (tx) =>
    tx.get<{
      showComments?: boolean;
      showMentions?: boolean;
      showRecommends?: boolean;
    } | null>("post_preferences"),
  );

  // Get local published at from Replicache (session-only state, not persisted to DB)
  let publishedAt = useLocalPublishedAt((s) =>
    pub?.doc ? s[pub?.doc] : undefined,
  );

  return (
    <ActionButton
      primary
      className="w-fit! sm:w-fill!"
      labelOnMobile
      icon={<PublishSmall className="shrink-0" />}
      label={isLoading ? <DotLoader /> : "Update!"}
      disabled={isLoading}
      onClick={async () => {
        if (!pub || isLoading) return;
        setIsLoading(true);
        let result: Awaited<ReturnType<typeof publishToPublication>>;
        try {
          result = await publishToPublication({
            root_entity: rootEntity,
            publication_uri: pub.publications?.uri,
            leaflet_id: permission_token.id,
            title: currentTitle,
            description: currentDescription,
            tags: currentTags,
            publishedAt: publishedAt?.toISOString(),
            postPreferences,
          });
        } catch (error) {
          console.error(error);
          toaster({
            content: "We couldn't publish this. Please try again!",
            type: "error",
          });
          return;
        } finally {
          setIsLoading(false);
          mutate();
        }

        if (!result.success) {
          toaster({
            content: isOAuthSessionError(result.error) ? (
              <OAuthErrorMessage
                error={result.error}
                viewerDid={identity?.atp_did ?? undefined}
              />
            ) : (
              result.error.message
            ),
            type: "error",
          });
          return;
        }

        // Generate URL based on whether it's in a publication or standalone
        let docUrl = pub.publications
          ? getDocumentURL(result.record, result.uri, pub.publications)
          : `https://leaflet.pub/p/${identity?.atp_did}/${result.rkey}`;

        toaster({
          content: (
            <div className="font-bold">
              {pub.doc ? "Updated! " : "Published! "}
              <SpeedyLink className="underline text-accent-2!" href={docUrl}>
                See Published Post
              </SpeedyLink>
            </div>
          ),
          type: "success",
        });
      }}
    />
  );
};

const PublishToPublicationButton = (props: { entityID: string }) => {
  let { identity } = useIdentityData();
  let { permission_token } = useReplicache();
  let query = useSearchParams();
  let [open, setOpen] = useState(query.get("publish") !== null);

  let isMobile = useIsMobile();
  identity && identity.atp_did && identity.publications.length > 0;
  let [selectedPub, setSelectedPub] = useState<string | undefined>(undefined);
  let router = useRouter();
  let { title, entitiesToDelete } = useTitle(props.entityID);
  let [description, setDescription] = useState("");

  let publications = useMemo(() => {
    if (!identity) return [];
    let byUri = new Map<
      string,
      NonNullable<typeof identity>["publications"][number]
    >();
    for (let p of [
      ...identity.publications,
      ...identity.contributor_publications,
    ])
      byUri.set(p.uri, p);
    return [...byUri.values()];
  }, [identity]);

  return (
    <Popover
      asChild
      open={open}
      onOpenChange={(o) => setOpen(o)}
      side={isMobile ? "top" : "right"}
      align={isMobile ? "center" : "start"}
      className="sm:max-w-xs w-[1000px] p-0!"
      trigger={
        <ActionButton
          primary
          className="sm:w-full! w-fit!"
          labelOnMobile
          icon={<PublishSmall className="shrink-0" />}
          label={"Publish!"}
        />
      }
    >
      {!identity || !identity.atp_did ? (
        <div className="p-1">
          <div
            className={`bg-[var(--accent-light)] w-full rounded-md flex flex-col  text-center justify-center p-2 pb-4 `}
          >
            <div className="mx-auto pt-2 scale-90">
              <PubListEmptyIllo />
            </div>
            <div className="pt-1 font-bold">Publish to Atmosphere</div>
            {
              <>
                <div className="pb-2 text-secondary text-sm">
                  {!identity ? `Log in with` : "Link"} an Atmosphere account
                  <br /> to start publishing!
                </div>

                <LoginModal
                  noEmailLogin
                  trigger={
                    <ButtonPrimary compact className="mx-auto">
                      {!identity ? `Log in` : "Link"}
                    </ButtonPrimary>
                  }
                />
              </>
            }
          </div>
        </div>
      ) : (
        <div className="publishToPubForm p-3 flex flex-col overflow-scroll max-h-full min-h-0">
          <PostDetailsForm
            title={title}
            description={description}
            setDescription={setDescription}
          />
          <hr className="border-border-light my-3" />
          <div>
            <PubSelector
              publications={publications}
              selectedPub={selectedPub}
              setSelectedPub={setSelectedPub}
            />
          </div>
          <hr className="border-border-light mt-3 mb-2" />

          <div className="flex gap-2 items-center place-self-end">
            {selectedPub !== "looseleaf" && selectedPub && (
              <SaveAsDraftButton
                selectedPub={selectedPub}
                leafletId={permission_token.id}
                metadata={{ title: title, description }}
                entitiesToDelete={entitiesToDelete}
              />
            )}
            <ButtonPrimary
              disabled={selectedPub === undefined}
              onClick={async (e) => {
                if (!selectedPub) return;
                e.preventDefault();
                if (selectedPub === "create") return;

                // For looseleaf, navigate without publication_uri
                if (selectedPub === "looseleaf") {
                  router.push(
                    `${permission_token.id}/publish?title=${encodeURIComponent(title)}&description=${encodeURIComponent(description)}&entitiesToDelete=${encodeURIComponent(JSON.stringify(entitiesToDelete))}`,
                  );
                } else {
                  router.push(
                    `${permission_token.id}/publish?publication_uri=${encodeURIComponent(selectedPub)}&title=${encodeURIComponent(title)}&description=${encodeURIComponent(description)}&entitiesToDelete=${encodeURIComponent(JSON.stringify(entitiesToDelete))}`,
                  );
                }
              }}
            >
              Next{selectedPub === "create" && ": Create Pub!"}
            </ButtonPrimary>
          </div>
        </div>
      )}
    </Popover>
  );
};

const SaveAsDraftButton = (props: {
  selectedPub: string | undefined;
  leafletId: string;
  metadata: { title: string; description: string };
  entitiesToDelete: string[];
}) => {
  let { mutate } = useLeafletPublicationData();
  let { rep, rootEntity } = useReplicache();
  let entity_set = useEntitySetContext();
  let firstPage = useEntity(rootEntity, "root/page")[0]?.data.value;
  let [isLoading, setIsLoading] = useState(false);

  return (
    <ButtonTertiary
      onClick={async (e) => {
        if (!props.selectedPub) return;
        if (props.selectedPub === "create") return;
        e.preventDefault();
        setIsLoading(true);
        await moveLeafletToPublication(
          props.leafletId,
          props.selectedPub,
          props.metadata,
          props.entitiesToDelete,
        );
        if (rep && firstPage)
          await addPostHeaderBlock(rep, {
            page: firstPage,
            permission_set: entity_set.set,
          });
        await Promise.all([rep?.pull(), mutate()]);
        setIsLoading(false);
      }}
    >
      {isLoading ? <DotLoader /> : "Save as Draft"}
    </ButtonTertiary>
  );
};

const PostDetailsForm = (props: {
  title: string;
  description: string;
  setDescription: (d: string) => void;
}) => {
  return (
    <div className="postDetailsContent flex flex-col gap-1 ">
      <div className="text-sm text-tertiary">Post Details</div>
      <div className="flex flex-col gap-2">
        <InputWithLabel label="Title" value={props.title} disabled />
        <InputWithLabel
          label="Description (optional)"
          textarea
          value={props.description}
          className="h-[4lh]"
          onChange={(e) => props.setDescription(e.currentTarget.value)}
        />
      </div>
    </div>
  );
};

const PubSelector = (props: {
  selectedPub: string | undefined;
  setSelectedPub: (s: string) => void;
  publications: {
    identity_did: string;
    indexed_at: string;
    name: string;
    record: Json | null;
    uri: string;
  }[];
}) => {
  // HEY STILL TO DO
  // test out logged out, logged in but no pubs, and pubbed up flows

  return (
    <div className="flex flex-col gap-1">
      <div className="text-sm text-tertiary">Publish to…</div>
      {props.publications.length === 0 || props.publications === undefined ? (
        <div className="flex flex-col gap-1">
          <PubOption
            selected={props.selectedPub === "looseleaf"}
            onSelect={() => props.setSelectedPub("looseleaf")}
          >
            <LooseLeafSmall />
            <div className="flex flex-col leading-snug">
              <div className="text-secondary font-bold">
                Publish as Looseleaf
              </div>
              <div className="text-tertiary text-sm font-normal">
                Publish as a one-off doc to AT Proto
              </div>
            </div>
          </PubOption>
          <div className="flex gap-2 px-2 py-1 ">
            <PublishSmall className="shrink-0 text-border" />
            <div className="flex flex-col leading-snug">
              <div className="text-border font-bold">
                Publish to Publication
              </div>
              <div className="text-border text-sm font-normal">
                Publish to a blog on AT Proto
              </div>
              <hr className="my-2 border-border-light border-dashed" />
              <div className="text-tertiary text-sm font-normal ">
                You don't have any Publications yet.{" "}
                <a target="_blank" href="/lish/createPub">
                  Create one
                </a>{" "}
                to get started!
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <PubOption
            selected={props.selectedPub === "looseleaf"}
            onSelect={() => props.setSelectedPub("looseleaf")}
          >
            <LooseLeafSmall />
            Publish as Looseleaf
          </PubOption>
          <hr className="border-border-light border-dashed " />
          {props.publications.map((p) => {
            let pubRecord = normalizePublicationRecord(p.record);
            return (
              <PubOption
                key={p.uri}
                selected={props.selectedPub === p.uri}
                onSelect={() => props.setSelectedPub(p.uri)}
              >
                <>
                  <PubIcon
                    icon={
                      pubRecord?.icon
                        ? blobRefToSrc(
                            pubRecord.icon.ref,
                            new AtUri(p.uri).host,
                          )
                        : undefined
                    }
                    pubName={p.name}
                  />
                  {p.name}
                </>
              </PubOption>
            );
          })}
          <div className="flex items-center px-2 py-1 text-accent-contrast gap-2">
            <AddTiny className="m-1 shrink-0" />

            <a target="_blank" href="/lish/createPub">
              Start a new Publication
            </a>
          </div>
        </div>
      )}
    </div>
  );
};

const PubOption = (props: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) => {
  return (
    <button
      className={`flex gap-2 menuItem font-bold text-secondary ${props.selected && "bg-[var(--accent-light)]! outline! outline-offset-1! outline-accent-contrast!"}`}
      onClick={() => {
        props.onSelect();
      }}
    >
      {props.children}
    </button>
  );
};

let useTitle = (entityID: string) => {
  let rootPage = useEntity(entityID, "root/page")[0].data.value;
  let isCanvas = useEntity(rootPage, "page/type")?.data.value === "canvas";
  let blocks = usePageReadingOrder(rootPage).filter(
    (b) => b.type === "text" || b.type === "heading",
  );
  let firstBlockEntity = blocks[0]?.entityID ?? null;
  let firstBlockType = blocks[0]?.type;

  let firstBlockText = useEntity(firstBlockEntity, "block/text")?.data.value;

  const leafletTitle = useMemo(() => {
    if (!firstBlockText) return "Untitled";
    let doc = new Y.Doc();
    const update = base64.toByteArray(firstBlockText);
    Y.applyUpdate(doc, update);
    let nodes = doc.getXmlElement("prosemirror").toArray();
    return YJSFragmentToString(nodes[0]) || "Untitled";
  }, [firstBlockText]);

  // Only handle second block logic for linear documents, not canvas
  let secondBlock = !isCanvas ? blocks[1] : undefined;
  let secondBlockTextValue = useEntity(
    secondBlock?.entityID || null,
    "block/text",
  )?.data.value;
  const secondBlockText = useMemo(() => {
    if (!secondBlockTextValue) return "";
    let doc = new Y.Doc();
    const update = base64.toByteArray(secondBlockTextValue);
    Y.applyUpdate(doc, update);
    let nodes = doc.getXmlElement("prosemirror").toArray();
    return YJSFragmentToString(nodes[0]) || "";
  }, [secondBlockTextValue]);

  let entitiesToDelete = useMemo(() => {
    let etod: string[] = [];
    // Only delete first block if it's a heading type
    if (firstBlockType === "heading" && firstBlockEntity) {
      etod.push(firstBlockEntity);
    }
    // Delete second block if it's empty text (only for linear documents)
    if (
      !isCanvas &&
      secondBlockText.trim() === "" &&
      secondBlock?.type === "text"
    ) {
      etod.push(secondBlock.entityID);
    }
    return etod;
  }, [
    firstBlockEntity,
    firstBlockType,
    secondBlockText,
    secondBlock,
    isCanvas,
  ]);

  return { title: leafletTitle, entitiesToDelete };
};
