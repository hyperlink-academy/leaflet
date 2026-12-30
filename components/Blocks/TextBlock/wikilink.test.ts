// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { Node } from "prosemirror-model";
import { schema } from "./schema";
import { inputrules } from "./inputRules";
import { trackUndoRedo } from "./mountProsemirror";
import { createUndoManager } from "src/undoManager";
import {
  insertWikilink,
  restoreWikilinkQuery,
  wikilinkRange,
} from "./wikilink";

// Reached through the editor's imports, and throws without credentials.
vi.mock("supabase/serverClient", () => ({ supabaseServerClient: {} }));

const strong = schema.marks.strong.create();
const post = {
  uri: "at://did:plc:me/site.standard.document/garden",
  title: "Garden",
};

function editor(content: Node[], caret?: number) {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, content),
  ]);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, caret ?? doc.content.size - 1),
  });
}

const docStart = editor([]).selection.from;

describe("[[ trigger", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function type(content: Node[], { composing = false } = {}) {
    const open = vi.fn();
    const plugin = inputrules(
      { current: {} } as any,
      { current: null },
      createUndoManager(),
      undefined,
      open,
    );
    const state = editor(content);
    const { from, to } = state.selection;
    const handled = plugin.props.handleTextInput!.call(
      plugin,
      { state, composing, dispatch: vi.fn() } as unknown as EditorView,
      from,
      to,
      "[",
      () => state.tr.insertText("[", from, to),
    );
    vi.runAllTimers();
    // The bracket itself is always left for ProseMirror to insert.
    expect(handled).toBeFalsy();
    return open.mock.calls.length > 0;
  }

  test("opens at the start of a block and after prose", () => {
    expect(type([schema.text("[")])).toBe(true);
    expect(type([schema.text("see [")])).toBe(true);
    expect(type([schema.text("see"), schema.text("[", [strong])])).toBe(true);
  });

  test("opens after a hard break", () => {
    expect(
      type([
        schema.text("a"),
        schema.nodes.hard_break.create(),
        schema.text("["),
      ]),
    ).toBe(true);
  });

  test("stays closed for one bracket, a third bracket, code and IME", () => {
    const code = schema.marks.code.create();
    expect(type([schema.text("see ")])).toBe(false);
    expect(type([schema.text("[[")])).toBe(false);
    expect(type([schema.text("a[", [code])])).toBe(false);
    expect(type([schema.text("[")], { composing: true })).toBe(false);
  });

  test("opens right after inline code", () => {
    expect(
      type([schema.text("x", [schema.marks.code.create()]), schema.text("[")]),
    ).toBe(true);
  });
});

describe("choosing a post", () => {
  test("replaces only the brackets and leaves the caret after the link", () => {
    const state = editor([schema.text("see [[, ok")], docStart + 6);
    const next = state.apply(insertWikilink(state, post)!);
    const paragraph = next.doc.firstChild!;
    expect(paragraph.childCount).toBe(3);
    expect(paragraph.child(0).text).toBe("see ");
    expect(paragraph.child(1).attrs).toMatchObject({
      atURI: post.uri,
      text: "Garden",
      href: undefined,
    });
    expect(paragraph.child(2).text).toBe(", ok");
    expect(next.selection.from).toBe(docStart + 5);
  });

  test("typing on keeps the surrounding formatting", () => {
    const state = editor([schema.text("bold [[", [strong])]);
    let next = state.apply(insertWikilink(state, post)!);
    next = next.apply(next.tr.insertText("!"));
    const last = next.doc.firstChild!.lastChild!;
    expect(last.text).toBe("!");
    expect(strong.isInSet(last.marks)).toBe(true);
  });

  test("does nothing once a collaborator has removed the brackets", () => {
    const state = editor([schema.text("hello")]);
    expect(wikilinkRange(state)).toBeNull();
    expect(insertWikilink(state, post)).toBeNull();
    expect(restoreWikilinkQuery(state, "garden")).toBeNull();
  });

  test("follows the brackets through an edit earlier in the block", () => {
    let state = editor([schema.text("see [[")]);
    state = state.apply(state.tr.insertText("Now ", docStart));
    const next = state.apply(insertWikilink(state, post)!);
    expect(next.doc.firstChild!.firstChild!.text).toBe("Now see ");
  });

  test("undo is its own step, and redo brings the link back", async () => {
    const undoManager = createUndoManager();
    let state = editor([schema.text("see ")]);
    const dispatch = (tr: ReturnType<EditorState["tr"]["setMeta"]>) => {
      const before = state;
      const after = state.apply(tr);
      trackUndoRedo(
        tr,
        undoManager,
        "block",
        () => void (state = before),
        () => void (state = after),
      );
      state = after;
    };
    dispatch(state.tr.insertText("[["));
    undoManager.withUndoGroup(() =>
      dispatch(insertWikilink(state, post)!.setMeta("externalUndoGroup", true)),
    );
    dispatch(state.tr.insertText(" more"));

    await undoManager.undo();
    expect(state.doc.firstChild!.lastChild!.type.name).toBe("atMention");
    await undoManager.undo();
    expect(state.doc.textContent).toBe("see [[");
    await undoManager.redo();
    expect(state.doc.firstChild!.lastChild!.type.name).toBe("atMention");
  });
});

test("letters typed before the menu took focus belong to the query", () => {
  const state = editor([schema.text("see [[ga")]);
  expect(wikilinkRange(state)?.query).toBe("ga");
  const chosen = state.apply(insertWikilink(state, post)!);
  expect(chosen.doc.textContent).toBe("see ");
  const dismissed = state.apply(restoreWikilinkQuery(state, "garden")!);
  expect(dismissed.doc.textContent).toBe("see [[garden");
  const emptied = state.apply(restoreWikilinkQuery(state, "")!);
  expect(emptied.doc.textContent).toBe("see [[");
  expect(restoreWikilinkQuery(state, "ga")).toBeNull();
});

test("dismissing puts the query back in the brackets' formatting", () => {
  const state = editor(
    [schema.text("see "), schema.text("[[", [strong]), schema.text(" end")],
    docStart + 6,
  );
  const next = state.apply(restoreWikilinkQuery(state, "garden]]")!);
  expect(next.doc.textContent).toBe("see [[garden]] end");
  expect(next.doc.firstChild!.child(1).text).toBe("[[garden]]");
  expect(next.selection.from).toBe(docStart + 14);
});
