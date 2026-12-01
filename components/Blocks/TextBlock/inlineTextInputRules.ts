import { InputRule, inputRules } from "prosemirror-inputrules";
import { EditorState } from "prosemirror-state";
import { useUIState } from "src/useUIState";
import { schema } from "./schema";

export const anchorInCodeMark = (
  state: EditorState,
  start: number,
  end: number,
) => {
  const codeMark = state.schema.marks.code;
  if (!codeMark) return false;
  const startMarks = state.doc.resolve(start).marks();
  const endMarks = state.doc.resolve(end).marks();
  return !!codeMark.isInSet(startMarks) || !!codeMark.isInSet(endMarks);
};

export const inlineMarkInputRules = (): InputRule[] => [
  //Strikethrough
  new InputRule(/\~\~([^*]+)\~\~$/, (state, match, start, end) => {
    if (anchorInCodeMark(state, start, end)) return null;
    const [fullMatch, content] = match;
    const { tr } = state;
    if (content) {
      tr.replaceWith(start, end, state.schema.text(content))
        .addMark(
          start,
          start + content.length,
          schema.marks.strikethrough.create(),
        )
        .removeStoredMark(schema.marks.strikethrough);
      return tr;
    }
    return null;
  }),

  //Highlight
  new InputRule(/\=\=([^*]+)\=\=$/, (state, match, start, end) => {
    if (anchorInCodeMark(state, start, end)) return null;
    const [fullMatch, content] = match;
    const { tr } = state;
    if (content) {
      tr.replaceWith(start, end, state.schema.text(content))
        .addMark(
          start,
          start + content.length,
          schema.marks.highlight.create({
            color: useUIState.getState().lastUsedHighlight || "1",
          }),
        )
        .removeStoredMark(schema.marks.highlight);
      return tr;
    }
    return null;
  }),

  //Bold
  new InputRule(/\*\*([^*]+)\*\*$/, (state, match, start, end) => {
    if (anchorInCodeMark(state, start, end)) return null;
    const [fullMatch, content] = match;
    const { tr } = state;
    if (content) {
      tr.replaceWith(start, end, state.schema.text(content))
        .addMark(start, start + content.length, schema.marks.strong.create())
        .removeStoredMark(schema.marks.strong);
      return tr;
    }
    return null;
  }),

  //Code
  new InputRule(/\`([^`]+)\`$/, (state, match, start, end) => {
    if (anchorInCodeMark(state, start, end)) return null;
    const [fullMatch, content] = match;
    const { tr } = state;
    if (content) {
      const startIndex = start + fullMatch.indexOf("`");
      tr.replaceWith(startIndex, end, state.schema.text(content))
        .addMark(
          startIndex,
          startIndex + content.length,
          schema.marks.code.create(),
        )
        .removeStoredMark(schema.marks.code);
      return tr;
    }
    return null;
  }),

  //Italic
  new InputRule(/(?:^|[^*])\*([^*]+)\*$/, (state, match, start, end) => {
    if (anchorInCodeMark(state, start, end)) return null;
    const [fullMatch, content] = match;
    const { tr } = state;
    if (content) {
      const startIndex = start + fullMatch.indexOf("*");
      tr.replaceWith(startIndex, end, state.schema.text(content))
        .addMark(
          startIndex,
          startIndex + content.length,
          schema.marks.em.create(),
        )
        .removeStoredMark(schema.marks.em);
      return tr;
    }
    return null;
  }),
];

// Cells and footnotes use the inline shortcuts without document block transformations.
export const inlineTextInputRules = () =>
  inputRules({ rules: inlineMarkInputRules() });
