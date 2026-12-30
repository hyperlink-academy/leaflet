import type { readTable } from "src/replicache/table";
import { DOMSerializer, Slice } from "prosemirror-model";
import { yDocToProsemirror } from "y-prosemirror";
import * as Y from "yjs";
import { toByteArray } from "base64-js";
import { schema } from "components/Blocks/TextBlock/schema";
import {
  stripCommentMarks,
  stripFootnoteRefs,
} from "components/Blocks/TextBlock/stripCommentMarks";

function tableCellHTML(value: string) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, toByteArray(value));
    if (!doc.getXmlFragment("prosemirror").length) return "";
    const content = yDocToProsemirror(schema, doc).firstChild?.content;
    if (!content) return "";
    const slice = stripFootnoteRefs(
      stripCommentMarks(new Slice(content, 0, 0)),
    );
    const container = document.createElement("div");
    container.appendChild(
      DOMSerializer.fromSchema(schema).serializeFragment(slice.content),
    );
    return container.innerHTML;
  } finally {
    doc.destroy();
  }
}

export function renderTableHTML(table: {
  values: readonly (readonly (string | undefined)[])[];
  alignments: ReadonlyArray<
    ReturnType<typeof readTable>["alignments"][number] | undefined
  >;
  header: boolean;
  striped: boolean;
  borders: boolean;
}) {
  const rendered = table.values.map((row, i) => {
    const Cell = i === 0 && table.header ? "th" : "td";
    return (
      <tr key={i}>
        {row.map((text, j) => (
          <Cell
            key={j}
            scope={Cell === "th" ? "col" : undefined}
            align={
              table.alignments[j] === "left" ? undefined : table.alignments[j]
            }
            dangerouslySetInnerHTML={{
              __html: text ? tableCellHTML(text) : "",
            }}
          />
        ))}
      </tr>
    );
  });
  return (
    <table
      data-leaflet-table="1"
      data-style={table.striped ? "striped" : undefined}
      data-borders={table.borders ? undefined : false}
    >
      {table.header && <thead>{rendered[0]}</thead>}
      <tbody>{table.header ? rendered.slice(1) : rendered}</tbody>
    </table>
  );
}
