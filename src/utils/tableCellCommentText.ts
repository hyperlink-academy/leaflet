import * as Y from "yjs";
import { fromByteArray, toByteArray } from "base64-js";
import type { Delta } from "./yjsFragmentToString";

export function copyTableCellText(value: string) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, toByteArray(value));
    let changed = false;
    // Preserve Yjs text IDs so optimistic and server copies still merge.
    function visit(fragment: Y.XmlFragment) {
      for (const node of fragment.toArray()) {
        if (node instanceof Y.XmlElement) visit(node);
        if (!(node instanceof Y.XmlText)) continue;
        let index = 0;
        for (const delta of node.toDelta() as Delta[]) {
          const length = delta.insert.length;
          if (delta.attributes?.comment) {
            node.format(index, length, { comment: null });
            changed = true;
          }
          index += length;
        }
      }
    }
    visit(doc.getXmlFragment("prosemirror"));
    return changed ? fromByteArray(Y.encodeStateAsUpdate(doc)) : value;
  } finally {
    doc.destroy();
  }
}
