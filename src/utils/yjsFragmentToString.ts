import { Doc, XmlElement, XmlText, XmlHook, applyUpdate } from "yjs";
import { toByteArray } from "base64-js";

export type Delta = {
  insert: string;
  attributes?: {
    strong?: {};
    code?: {};
    em?: {};
    underline?: {};
    strikethrough?: {};
    highlight?: { color: string };
    comment?: { commentID: string };
    link?: { href: string };
  };
};

export function YJSFragmentToString(
  node: XmlElement | XmlText | XmlHook,
): string {
  if (node.constructor === XmlElement) {
    // Handle hard_break nodes specially
    if (node.nodeName === "hard_break") {
      return "\n";
    }
    // Handle inline mention nodes
    if (node.nodeName === "didMention" || node.nodeName === "atMention") {
      return node.getAttribute("text") || "";
    }
    // Handle footnote nodes - emit placeholder
    if (node.nodeName === "footnote") {
      return "*";
    }
    return node
      .toArray()
      .map((f) => YJSFragmentToString(f))
      .join("");
  }
  if (node.constructor === XmlText) {
    return (node.toDelta() as Delta[])
      .map((d) => {
        return d.insert;
      })
      .join("");
  }
  return "";
}

export function yjsUpdateToPlaintext(value: string): string {
  const doc = new Doc();
  try {
    applyUpdate(doc, toByteArray(value));
    return doc
      .getXmlFragment("prosemirror")
      .toArray()
      .map(YJSFragmentToString)
      .join("\n");
  } finally {
    doc.destroy();
  }
}
