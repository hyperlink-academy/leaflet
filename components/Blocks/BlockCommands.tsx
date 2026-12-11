import type { Fact, ReplicacheMutators } from "src/replicache";
import { useUIState } from "src/useUIState";

import { generateKeyBetween } from "fractional-indexing";
import { focusPage } from "src/utils/focusPage";
import { getEditorPrefs } from "src/utils/editorPrefs";
import { v7 } from "uuid";
import type { GatePolicy } from "src/membership";
import type { ContentGateConfig } from "src/publicationDefaults";
import { Replicache } from "replicache";
import { setEditorState, useEditorStates } from "src/state/useEditorState";
import { elementId } from "src/utils/elementId";
import { UndoManager } from "src/undoManager";
import { focusBlock } from "src/utils/focusBlock";
import { usePollBlockUIState } from "./PollBlock/pollBlockState";
import { focusElement } from "src/utils/focusElement";
import { BlockButtonSmall } from "components/Icons/BlockButtonSmall";
import { BlockCalendarSmall } from "components/Icons/BlockCalendarSmall";
import { BlockCanvasPageSmall } from "components/Icons/BlockCanvasPageSmall";
import { BlockPostHeaderSmall } from "components/Icons/BlockPostHeaderSmall";
import { BlockEmbeddedCanvasSmall } from "components/Icons/BlockEmbeddedCanvasSmall";
import { EMBEDDED_CANVAS_SIZES } from "src/utils/embeddedCanvasSize";
import { BlockDocPageSmall } from "components/Icons/BlockDocPageSmall";
import { BlockEmbedSmall } from "components/Icons/BlockEmbedSmall";
import { BlockImageSmall } from "components/Icons/BlockImageSmall";
import { ImageGallerySmall } from "components/Icons/ImageGallerySmall";
import { BlockMailboxSmall } from "components/Icons/BlockMailboxSmall";
import { BlockPollSmall } from "components/Icons/BlockPollSmall";
import { PostListSmall } from "components/Icons/PostListSmall";
import { RecommendFilledSmall } from "components/Icons/RecommendFilledSmall";
import {
  ParagraphSmall,
  Header1Small,
  Header2Small,
  Header3Small,
} from "components/Icons/BlockTextSmall";
import { LinkSmall } from "components/Icons/LinkSmall";
import { BlockRSVPSmall } from "components/Icons/BlockRSVPSmall";
import {
  ListUnorderedSmall,
  ListOrderedSmall,
} from "components/Toolbar/ListToolbar";
import { BlockMathSmall } from "components/Icons/BlockMathSmall";
import { BlockCodeSmall } from "components/Icons/BlockCodeSmall";
import { QuoteSmall } from "components/Icons/QuoteSmall";
import { LockTiny } from "components/Icons/LockTiny";
import { ReplySmall } from "components/Icons/ReplySmall";
import { HelpSmall } from "components/Icons/HelpSmall";
import { LAST_USED_CODE_LANGUAGE_KEY } from "src/utils/codeLanguageStorage";
import { getPageBlocks } from "src/replicache/getBlocks";
import { focusNewTable } from "./TableBlock";
import { BlockTableSmall } from "components/Icons/BlockTableSmall";

type Props = {
  parent: string;
  entityID: string | null;
  position: string | null;
  nextPosition: string | null;
  factID?: string | undefined;
  first?: boolean;
  className?: string;
};

async function createBlockWithType(
  rep: Replicache<ReplicacheMutators>,
  args: {
    entity_set: string;
    parent: string;
    position: string | null;
    nextPosition: string | null;
    entityID: string | null;
  },
  type: Fact<"block/type">["data"]["value"],
) {
  let entity;

  if (!args.entityID) {
    entity = v7();
    await rep?.mutate.addBlock({
      parent: args.parent,
      factID: v7(),
      permission_set: args.entity_set,
      type: type,
      position: generateKeyBetween(args.position, args.nextPosition),
      newEntityID: entity,
    });
  } else {
    entity = args.entityID;
    await rep?.mutate.assertFact({
      entity,
      attribute: "block/type",
      data: { type: "block-type-union", value: type },
    });
  }
  return entity;
}

function clearCommandSearchText(entityID: string) {
  let existingState = useEditorStates.getState().editorStates[entityID];
  if (!existingState) return;
  let tr = existingState.editor.tr;
  tr.deleteRange(1, tr.doc.content.size - 1);
  // Dispatch through the view so trackUndoRedo records an inverse entry;
  // a direct apply left the cleared "/query" scaffolding with no inverse and
  // it reappeared on redo. Fall back to a direct state write if unmounted.
  if (existingState.view) {
    existingState.view.dispatch(tr);
  } else {
    setEditorState(entityID, { editor: existingState.editor.apply(tr) });
  }
}

type Command = {
  name: string;
  icon: React.ReactNode;
  type: string;
  alternateNames?: string[];
  hiddenInPublication?: boolean;
  hiddenOnPublicationPage?: boolean;
  hiddenInPost?: boolean;
  publicationOnly?: boolean;
  // Only offered to users with an atproto account: the feature lives in
  // records on the author's PDS.
  atprotoOnly?: boolean;
  // Only offered on canvas pages; linear documents render the equivalent
  // above their blocks already.
  canvasOnly?: boolean;
  hiddenOnCanvas?: boolean;
  // Not offered inside a question's answer, whose published form renders
  // only self-contained blocks.
  hiddenInAnswer?: boolean;
  // Only shown when the current page is the post's first page and no
  // delimiter exists yet (gating is computed against the served first page,
  // and one delimiter is enough).
  membersOnlyDelimiter?: boolean;
  onSelect: (
    rep: Replicache<ReplicacheMutators>,
    props: Props & {
      entity_set: string;
      hasPaidTiers?: boolean;
      lastContentGate?: ContentGateConfig | null;
    },
    undoManager: UndoManager,
  ) => Promise<any>;
};
export const blockCommands: Command[] = [
  // please keep these in the order that they appear in the menu, grouped by type
  {
    name: "Text",
    icon: <ParagraphSmall />,
    type: "text",
    onSelect: async (rep, props, um) => {
      props.entityID && clearCommandSearchText(props.entityID);
      let entity = await createBlockWithType(rep, props, "text");
      clearCommandSearchText(entity);
    },
  },
  {
    name: "Title",
    icon: <Header1Small />,
    type: "text",
    alternateNames: ["h1"],
    onSelect: async (rep, props, um) => {
      await setHeaderCommand(1, rep, props);
    },
  },
  {
    name: "Header",
    icon: <Header2Small />,
    type: "text",
    alternateNames: ["h2"],
    onSelect: async (rep, props, um) => {
      await setHeaderCommand(2, rep, props);
    },
  },
  {
    name: "Subheader",
    icon: <Header3Small />,
    type: "text",
    alternateNames: ["h3"],
    onSelect: async (rep, props, um) => {
      await setHeaderCommand(3, rep, props);
    },
  },
  {
    name: "Unordered List",
    icon: <ListUnorderedSmall />,
    alternateNames: ["Bulleted List"],
    type: "text",
    onSelect: async (rep, props, um) => {
      let entity = await createBlockWithType(rep, props, "text");
      await rep?.mutate.assertFact({
        entity,
        attribute: "block/is-list",
        data: { value: true, type: "boolean" },
      });
      clearCommandSearchText(entity);
    },
  },
  {
    name: "Ordered List",
    icon: <ListOrderedSmall />,
    type: "text",
    alternateNames: ["Numbered List"],
    onSelect: async (rep, props, um) => {
      let entity = await createBlockWithType(rep, props, "text");
      await rep?.mutate.assertFact([
        {
          entity,
          attribute: "block/is-list",
          data: { value: true, type: "boolean" },
        },
        {
          entity,
          attribute: "block/list-style",
          data: { value: "ordered", type: "list-style-union" },
        },
      ]);
      clearCommandSearchText(entity);
    },
  },
  {
    name: "Block Quote",
    icon: <QuoteSmall />,
    type: "text",
    onSelect: async (rep, props, um) => {
      if (props.entityID) clearCommandSearchText(props.entityID);
      let entity = await createBlockWithType(rep, props, "blockquote");
      clearCommandSearchText(entity);
    },
  },

  {
    name: "Image",
    icon: <BlockImageSmall />,
    type: "block",
    onSelect: async (rep, props, um) => {
      props.entityID && clearCommandSearchText(props.entityID);
      let entity = await createBlockWithType(rep, props, "image");
      setTimeout(() => {
        let el = document.getElementById(elementId.block(entity).input);
        el?.focus();
      }, 100);
      um.add({
        undo: () => {
          focusTextBlock(entity);
        },
        redo: () => {
          let el = document.getElementById(elementId.block(entity).input);
          el?.focus();
        },
      });
    },
  },
  {
    name: "Image Gallery",
    icon: <ImageGallerySmall />,
    type: "block",
    alternateNames: ["gallery", "images", "carousel"],
    onSelect: async (rep, props, um) => {
      props.entityID && clearCommandSearchText(props.entityID);
      let entity = await createBlockWithType(rep, props, "image-gallery");
      setTimeout(() => {
        let el = document.getElementById(elementId.block(entity).input);
        el?.focus();
      }, 100);
      um.add({
        undo: () => {
          focusTextBlock(entity);
        },
        redo: () => {
          let el = document.getElementById(elementId.block(entity).input);
          el?.focus();
        },
      });
    },
  },
  {
    name: "External Link",
    icon: <LinkSmall />,
    type: "block",
    onSelect: async (rep, props) => {
      await createBlockWithType(rep, props, "link");
    },
  },
  {
    name: "Button",
    icon: <BlockButtonSmall />,
    type: "block",
    onSelect: async (rep, props, um) => {
      props.entityID && clearCommandSearchText(props.entityID);
      await createBlockWithType(rep, props, "button");
      um.add({
        undo: () => {
          props.entityID && focusTextBlock(props.entityID);
        },
        redo: () => {},
      });
    },
  },
  {
    name: "Divider",
    icon: "—",
    type: "block",
    alternateNames: ["Horizontal Rule", "hr"],
    onSelect: async (rep, props, um) => {
      props.entityID && clearCommandSearchText(props.entityID);
      await createBlockWithType(rep, props, "horizontal-rule");
      um.add({
        undo: () => {
          props.entityID && focusTextBlock(props.entityID);
        },
        redo: () => {},
      });
    },
  },
  {
    name: "Table",
    icon: <BlockTableSmall />,
    type: "block",
    alternateNames: ["grid", "spreadsheet"],
    onSelect: async (rep, props, um) => {
      const table = props.entityID ?? v7();
      focusNewTable(table);
      const rows = Array.from({ length: 3 }, () => ({
        entityID: v7(),
        factID: v7(),
      }));
      const columns = Array.from({ length: 2 }, () => ({
        entityID: v7(),
        factID: v7(),
      }));
      await um.withUndoGroup(async () => {
        props.entityID && clearCommandSearchText(props.entityID);
        await rep.mutate.createTable({
          parent: props.parent,
          permission_set: props.entity_set,
          table,
          tableFactID: v7(),
          position: props.entityID
            ? ""
            : generateKeyBetween(
                props.position || null,
                props.nextPosition || null,
              ),
          existingBlock: !!props.entityID,
          rows,
          columns,
        });
      });
      useUIState.getState().focusAndSelectBlock({
        entityID: table,
        parent: props.parent,
      });
    },
  },
  {
    name: "Poll",
    hiddenInAnswer: true,
    icon: <BlockPollSmall />,
    type: "block",
    onSelect: async (rep, props, um) => {
      let entity = await createBlockWithType(rep, props, "poll");
      let pollOptionEntity = v7();
      await rep.mutate.addPollOption({
        pollEntity: entity,
        pollOptionEntity,
        pollOptionName: "",
        factID: v7(),
        permission_set: props.entity_set,
      });
      await rep.mutate.addPollOption({
        pollEntity: entity,
        pollOptionEntity: v7(),
        pollOptionName: "",
        factID: v7(),
        permission_set: props.entity_set,
      });
      usePollBlockUIState.setState((s) => ({ [entity]: { state: "editing" } }));
      setTimeout(() => {
        focusElement(
          document.getElementById(
            elementId.block(entity).pollInput(pollOptionEntity),
          ) as HTMLInputElement | null,
        );
      }, 20);
      um.add({
        undo: () => {
          props.entityID && focusTextBlock(props.entityID);
        },
        redo: () => {
          setTimeout(() => {
            focusElement(
              document.getElementById(
                elementId.block(entity).pollInput(pollOptionEntity),
              ) as HTMLInputElement | null,
            );
          }, 20);
        },
      });
    },
  },
  {
    name: "Embed Website",
    icon: <BlockEmbedSmall />,
    type: "block",
    onSelect: async (rep, props) => {
      await createBlockWithType(rep, props, "embed");
    },
  },
  {
    name: "Embed HTML",
    icon: <BlockEmbedSmall />,
    type: "block",
    onSelect: async (rep, props) => {
      await createBlockWithType(rep, props, "html");
    },
  },
  {
    name: "Math",
    icon: <BlockMathSmall />,
    type: "block",
    hiddenInPublication: false,
    onSelect: async (rep, props) => {
      await createBlockWithType(rep, props, "math");
    },
  },
  {
    name: "Code",
    hiddenInAnswer: true,
    icon: <BlockCodeSmall />,
    type: "block",
    hiddenInPublication: false,
    onSelect: async (rep, props) => {
      let entity = await createBlockWithType(rep, props, "code");
      let lastLang = localStorage.getItem(LAST_USED_CODE_LANGUAGE_KEY);
      if (lastLang) {
        await rep.mutate.assertFact({
          entity,
          attribute: "block/code-language",
          data: { type: "string", value: lastLang },
        });
      }
    },
  },

  // EVENT STUFF
  {
    name: "Date and Time",
    hiddenInAnswer: true,
    icon: <BlockCalendarSmall />,
    type: "event",
    hiddenInPublication: true,
    onSelect: (rep, props) => {
      props.entityID && clearCommandSearchText(props.entityID);
      return createBlockWithType(rep, props, "datetime");
    },
  },

  // PAGE TYPES

  {
    name: "New Page",
    hiddenInAnswer: true,
    icon: <BlockDocPageSmall />,
    type: "page",
    hiddenOnPublicationPage: true,
    onSelect: async (rep, props, um) => {
      props.entityID && clearCommandSearchText(props.entityID);
      let entity = await createBlockWithType(rep, props, "card");

      let newPage = v7();
      await rep?.mutate.addPageLinkBlock({
        blockEntity: entity,
        firstBlockFactID: v7(),
        firstBlockEntity: v7(),
        pageEntity: newPage,
        type: "doc",
        permission_set: props.entity_set,
        display: getEditorPrefs().pageLinkDisplay,
      });

      useUIState.getState().openPage(props.parent, newPage);
      um.add({
        undo: () => {
          useUIState.getState().closePage(newPage);
          setTimeout(
            () =>
              focusBlock(
                { parent: props.parent, entityID: entity, type: "text" },
                { type: "end" },
              ),
            100,
          );
        },
        redo: () => {
          useUIState.getState().openPage(props.parent, newPage);
          focusPage(newPage, rep, "focusFirstBlock");
        },
      });
      focusPage(newPage, rep, "focusFirstBlock");
    },
  },
  {
    name: "New Canvas",
    hiddenInAnswer: true,
    icon: <BlockCanvasPageSmall />,
    type: "page",
    hiddenOnPublicationPage: true,
    onSelect: async (rep, props, um) => {
      props.entityID && clearCommandSearchText(props.entityID);
      let entity = await createBlockWithType(rep, props, "card");

      let newPage = v7();
      await rep?.mutate.addPageLinkBlock({
        type: "canvas",
        blockEntity: entity,
        firstBlockFactID: v7(),
        firstBlockEntity: v7(),
        pageEntity: newPage,
        permission_set: props.entity_set,
        display: getEditorPrefs().pageLinkDisplay,
      });
      useUIState.getState().openPage(props.parent, newPage);
      focusPage(newPage, rep, "focusFirstBlock");
      um.add({
        undo: () => {
          useUIState.getState().closePage(newPage);
          setTimeout(
            () =>
              focusBlock(
                { parent: props.parent, entityID: entity, type: "text" },
                { type: "end" },
              ),
            100,
          );
        },
        redo: () => {
          useUIState.getState().openPage(props.parent, newPage);
          focusPage(newPage, rep, "focusFirstBlock");
        },
      });
    },
  },
  {
    name: "Drawing",
    hiddenInAnswer: true,
    icon: <BlockEmbeddedCanvasSmall />,
    type: "page",
    alternateNames: ["sketch", "diagram", "canvas"],
    hiddenOnPublicationPage: true,
    // Its canvas is edited as a page of its own, which a canvas can't hold.
    hiddenOnCanvas: true,
    onSelect: async (rep, props, um) => {
      props.entityID && clearCommandSearchText(props.entityID);
      let newPage = v7();
      let open = () => {
        useUIState.getState().openPage(props.parent, newPage);
        focusPage(newPage, rep);
      };
      // Opened straight away to draw in; undo closes it with the block.
      await um.withUndoGroup(async () => {
        let entity = await createBlockWithType(rep, props, "embedded-canvas");
        await rep.mutate.addEmbeddedCanvasBlock({
          blockEntity: entity,
          pageEntity: newPage,
          permission_set: props.entity_set,
          ...EMBEDDED_CANVAS_SIZES.medium,
        });
        um.add({
          undo: () => useUIState.getState().closePage(newPage),
          redo: open,
        });
      });
      open();
    },
  },
  {
    name: "Post List",
    hiddenInAnswer: true,
    icon: <PostListSmall />,
    type: "publication",
    alternateNames: ["posts", "archive", "feed", "listing"],
    publicationOnly: true,
    hiddenInPost: true,
    onSelect: async (rep, props) => {
      props.entityID && clearCommandSearchText(props.entityID);
      await createBlockWithType(rep, props, "posts-list");
    },
  },
  {
    name: "Recommended Pubs",
    hiddenInAnswer: true,
    icon: <RecommendFilledSmall />,
    type: "publication",
    alternateNames: ["recommendations", "recommended", "publications", "pubs"],
    publicationOnly: true,
    onSelect: async (rep, props) => {
      props.entityID && clearCommandSearchText(props.entityID);
      await createBlockWithType(rep, props, "recommended-pubs");
    },
  },
  {
    name: "Replies",
    hiddenInAnswer: true,
    icon: <ReplySmall />,
    type: "publication",
    alternateNames: ["reply", "responses", "respond", "webmention"],
    atprotoOnly: true,
    hiddenOnPublicationPage: true,
    onSelect: async (rep, props) => {
      props.entityID && clearCommandSearchText(props.entityID);
      await createBlockWithType(rep, props, "reply");
    },
  },
  {
    name: "Questions",
    hiddenInAnswer: true,
    icon: <HelpSmall />,
    type: "publication",
    alternateNames: ["question", "ask", "q&a", "ama", "answers"],
    atprotoOnly: true,
    hiddenOnPublicationPage: true,
    onSelect: async (rep, props) => {
      props.entityID && clearCommandSearchText(props.entityID);
      await createBlockWithType(rep, props, "questions");
    },
  },
  {
    name: "Post Title",
    hiddenInAnswer: true,
    icon: <BlockPostHeaderSmall />,
    type: "publication",
    alternateNames: ["header", "metadata", "byline", "post header"],
    publicationOnly: true,
    hiddenOnPublicationPage: true,
    canvasOnly: true,
    onSelect: async (rep, props) => {
      props.entityID && clearCommandSearchText(props.entityID);
      await createBlockWithType(rep, props, "post-header");
    },
  },
  {
    name: "Subscribe Form",
    hiddenInAnswer: true,
    icon: <BlockMailboxSmall />,
    type: "publication",
    alternateNames: ["subscribe", "newsletter", "email", "signup"],
    publicationOnly: true,
    onSelect: async (rep, props) => {
      props.entityID && clearCommandSearchText(props.entityID);
      await createBlockWithType(rep, props, "signup");
    },
  },
  {
    name: "Gated Content",
    hiddenInAnswer: true,
    icon: <LockTiny />,
    type: "publication",
    alternateNames: [
      "paywall",
      "gate",
      "members",
      "membership",
      "members only",
      "subscribers only",
      "premium",
    ],
    publicationOnly: true,
    hiddenOnPublicationPage: true,
    membersOnlyDelimiter: true,
    onSelect: async (rep, props, um) => {
      // The command is hidden once a delimiter exists, but re-check before
      // inserting in case the filter is working off stale data.
      let existing = getPageBlocks(rep, props.parent);
      if (existing.some((b) => b.type === "members-only-delimiter")) return;
      props.entityID && clearCommandSearchText(props.entityID);
      const entity = await createBlockWithType(
        rep,
        props,
        "members-only-delimiter",
      );
      const gate = props.lastContentGate;
      const audience: GatePolicy = gate?.audience ?? {
        audience: props.hasPaidTiers ? "paid" : "subscribers",
      };
      await rep.mutate.assertFact({
        entity,
        attribute: "block/members-only-audience",
        data: { type: "string", value: audience.audience },
      });
      if (audience.audience === "tiers")
        for (const tierId of audience.tierIds)
          await rep.mutate.assertFact({
            id: v7(),
            entity,
            attribute: "block/members-only-tier",
            data: { type: "string", value: tierId },
          });
      if (gate?.widerRelease) {
        await rep.mutate.assertFact({
          entity,
          attribute: "block/members-only-wider-release-timeline",
          data: { type: "string", value: gate.widerRelease.timeline },
        });
        await rep.mutate.assertFact({
          entity,
          attribute: "block/members-only-wider-release-audience",
          data: { type: "audience-union", value: gate.widerRelease.audience },
        });
      }
      um.add({
        undo: () => {
          props.entityID && focusTextBlock(props.entityID);
        },
        redo: () => {},
      });
    },
  },
];

async function setHeaderCommand(
  level: number,
  rep: Replicache<ReplicacheMutators>,
  props: Props & { entity_set: string },
) {
  let entity = await createBlockWithType(rep, props, "heading");
  await rep.mutate.assertFact({
    entity,
    attribute: "block/heading-level",
    data: { type: "number", value: level },
  });
  clearCommandSearchText(entity);
}
function focusTextBlock(entityID: string) {
  document.getElementById(elementId.block(entityID).text)?.focus();
}
