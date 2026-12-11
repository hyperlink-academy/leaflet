import { baseKeymap, toggleMark } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { useUIState } from "src/useUIState";
import { formattingKeymap } from "src/utils/prosemirror/formattingKeymap";
import { autolink } from "./autolink-plugin";
import { inlineInputRules } from "./inputRules";
import { schema } from "./schema";

// The editing behaviour shared by the inline-only editors (footnotes, table
// cells), placed after each editor's own keymap.
export const inlineEditorPlugins = () => [
  keymap({
    ...formattingKeymap(schema.marks),
    "Ctrl-Meta-h": (...args) =>
      toggleMark(schema.marks.highlight, {
        color: useUIState.getState().lastUsedHighlight,
      })(...args),
    "Shift-Enter": (state, dispatch) => {
      dispatch?.(
        state.tr
          .replaceSelectionWith(schema.nodes.hard_break.create())
          .scrollIntoView(),
      );
      return true;
    },
  }),
  inlineInputRules(),
  keymap(baseKeymap),
  autolink({
    type: schema.marks.link,
    shouldAutoLink: () => true,
    defaultProtocol: "https",
  }),
];
