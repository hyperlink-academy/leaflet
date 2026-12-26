// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { FactInput } from "src/replicache/mutations";
import { MAX_TABLE_CELLS } from "src/replicache/table";
import { createUndoManager } from "src/undoManager";
import { useEditorStates } from "src/state/useEditorState";
import type { BlockProps } from "../Block";
import { schema } from "./schema";
import { useHandlePaste } from "./useHandlePaste";

const { assertFact, focusBlock, notifyPaste, query } = vi.hoisted(() => ({
  assertFact: vi.fn(async (_facts: FactInput | FactInput[]) => {}),
  focusBlock: vi.fn(),
  notifyPaste: vi.fn(),
  query: vi.fn(),
}));
const undoManager = createUndoManager();
vi.mock("supabase/serverClient", () => ({}));
vi.mock("src/replicache", () => {
  const rep = {
    mutate: {
      assertFact,
      createEntity: async () => {},
      deleteEntity: async () => {},
    },
    query,
  };
  return { useReplicache: () => ({ rep, undoManager }) };
});
vi.mock("components/EntitySetProvider", () => ({
  useEntitySetContext: () => ({ set: "set" }),
}));
vi.mock("src/utils/focusBlock", () => ({ focusBlock }));
vi.mock("src/utils/addImage", () => ({}));
vi.mock("src/utils/addLinkBlock", () => ({}));
vi.mock("../ImageGalleryBlock/addGalleryImages", () => ({}));
vi.mock("../useClipboardDestination", () => ({
  useClipboardDestination: () => (_: string, canvas?: boolean) => ({ canvas }),
}));
vi.mock("../usePasteNotice", () => ({ usePasteNotice: () => notifyPaste }));

const table =
  '<table data-leaflet-table="1"><tbody><tr><td>A</td><td>B</td></tr></tbody></table>';
const poll = `<div data-leaflet-block="poll" data-leaflet-config='{"facts":[],"children":[]}'></div>`;
const copied = (html: string) =>
  `<div data-leaflet-selection="1">${html}</div>`;

const root = createRoot(document.createElement("div"));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  query.mockImplementation(async (read: (tx: unknown) => unknown) =>
    read({ scan: () => ({ toArray: async () => [] }) }),
  );
});
afterEach(() => {
  act(() => root.render(null));
  vi.clearAllMocks();
  useEditorStates.setState({ editorStates: {} });
});

async function paste(html: string, props: Partial<BlockProps> = {}) {
  useEditorStates.setState({
    editorStates: { active: { editor: EditorState.create({ schema }) } },
  } as never);
  let handle!: ReturnType<typeof useHandlePaste>;
  function Harness() {
    handle = useHandlePaste("active", {
      current: {
        entityID: "active",
        type: "text",
        parent: "page",
        position: "a0",
        nextPosition: null,
        pageType: "doc",
        ...props,
      } as BlockProps,
    });
    return null;
  }
  act(() => root.render(createElement(Harness)));
  const event = {
    clipboardData: {
      items: [],
      getData: (type: string) => (type === "text/html" ? html : ""),
    },
    preventDefault() {},
    stopPropagation() {},
  } as unknown as ClipboardEvent;
  expect(handle({} as EditorView, event)).toBe(true);
  await vi.waitFor(() => expect(notifyPaste).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve));
  return assertFact.mock.calls.flatMap(([facts]) => facts);
}

const blockTypes = (facts: FactInput[]) =>
  facts
    .filter((f) => f.attribute === "block/type")
    .map((f) => f.data.value)
    .sort();

test("a poll copied beside a table is pasted with it", async () => {
  expect(blockTypes(await paste(copied(table + poll)))).toEqual([
    "poll",
    "table",
  ]);
});

test("a copied table replaces the empty block it is pasted into", async () => {
  const facts = await paste(copied(table));
  expect(facts).toContainEqual({
    entity: "active",
    attribute: "block/type",
    data: { type: "block-type-union", value: "table" },
  });
  expect(facts.some((f) => f.attribute === "card/block")).toBe(false);
  expect(focusBlock).toHaveBeenCalledWith(
    { entityID: "active", type: "table", parent: "page" },
    { type: "top", left: -Infinity },
  );
});

test("a copied table pasted on a canvas becomes its own canvas block", async () => {
  const facts = await paste(copied(table), {
    parent: "canvas",
    pageType: "canvas",
  });
  expect(blockTypes(facts)).toEqual(["table"]);
  expect(facts.filter((f) => f.attribute === "canvas/block")).toHaveLength(1);
  expect(facts.some((f) => f.entity === "active")).toBe(false);
});

test("an oversized table is reported and nothing is pasted", async () => {
  const row = `<tr><td colspan="${MAX_TABLE_CELLS}">A</td><td>B</td></tr>`;
  const facts = await paste(copied(`<p>Intro</p><table>${row}</table>`));
  expect(facts).toEqual([]);
  expect(notifyPaste).toHaveBeenCalledWith(
    expect.objectContaining({ tableTooLarge: true }),
  );
});
