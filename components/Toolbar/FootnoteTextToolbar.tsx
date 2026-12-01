import { Separator } from "components/Layout";
import { LinkButton } from "./InlineLinkToolbar";
import { TextMarkButtons } from "./TextToolbar";
import { HighlightButton } from "./HighlightToolbar";
import { EditorCommentButton } from "./EditorCommentButton";

export const FootnoteTextToolbar = (props: {
  setToolbarState: (s: "default" | "link" | "highlight") => void;
  allowComments?: boolean;
}) => {
  return (
    <>
      <TextMarkButtons />
      <HighlightButton setToolbarState={props.setToolbarState} />
      <Separator classname="h-6!" />
      <LinkButton setToolbarState={props.setToolbarState} />
      {props.allowComments && <EditorCommentButton />}
    </>
  );
};
