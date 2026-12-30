import { EditorState, TextSelection, Transaction } from "prosemirror-state";
import { schema } from "./schema";

// The [[ that opened the menu and anything typed after it before the menu took
// focus. The caret stays at its end while the menu is open and is carried along
// by collaborators' edits; null when someone has since removed the brackets.
export function wikilinkRange(state: EditorState) {
  const { $from } = state.selection;
  const before = $from.parent.textBetween(
    0,
    $from.parentOffset,
    undefined,
    "\ufffc",
  );
  const match = /\[\[([^[\]\ufffc]*)$/.exec(before);
  if (!match) return null;
  return {
    from: $from.pos - match[0].length,
    to: $from.pos,
    query: match[1],
  };
}

export function insertWikilink(
  state: EditorState,
  document: { uri: string; title: string },
): Transaction | null {
  const range = wikilinkRange(state);
  if (!range) return null;
  const marks = state.doc.resolve(range.to).marks();
  const tr = state.tr.replaceWith(
    range.from,
    range.to,
    // No href: it would pin today's URL, where the at-uri resolves to the
    // document's current one on click.
    schema.nodes.atMention.create({
      atURI: document.uri,
      text: document.title,
    }),
  );
  return (
    tr
      .setSelection(TextSelection.create(tr.doc, range.from + 1))
      // The mention carries no marks, so typing on would lose the formatting.
      .setStoredMarks(marks)
  );
}

// Puts a dismissed query back where it would be had it been typed inline.
export function restoreWikilinkQuery(
  state: EditorState,
  query: string,
): Transaction | null {
  const range = wikilinkRange(state);
  if (!range || range.query === query) return null;
  const start = range.to - range.query.length;
  const marks = state.doc.resolve(range.to).marks();
  const tr = query
    ? state.tr.replaceWith(start, range.to, schema.text(query, marks))
    : state.tr.delete(start, range.to);
  return tr.setSelection(TextSelection.create(tr.doc, start + query.length));
}
