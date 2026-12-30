import { htmlToMarkdown } from "src/htmlMarkdownParsers";

function tableTSV(html: string) {
  const table = new DOMParser()
    .parseFromString(html, "text/html")
    .querySelector("table");
  if (!table) return "";
  for (const br of table.querySelectorAll("br")) br.replaceWith("\n");
  return Array.from(table.rows, (row) =>
    Array.from(row.cells, (cell) => {
      const value = cell.textContent ?? "";
      return /["\t\r\n]/.test(value)
        ? `"${value.replaceAll('"', '""')}"`
        : value;
    }).join("\t"),
  ).join("\n");
}

export async function writeSelectionClipboard(
  html: Promise<string>,
  table: boolean,
) {
  const formats: Record<string, Promise<Blob>> = {
    "text/html": html.then((value) => new Blob([value], { type: "text/html" })),
    "text/plain": html.then(
      (value) => new Blob([htmlToMarkdown(value)], { type: "text/plain" }),
    ),
  };
  const tsv = "text/tab-separated-values";
  if (table) {
    const type = [tsv, `web ${tsv}`].find((type) =>
      ClipboardItem.supports?.(type),
    );
    if (type)
      formats[type] = html.then(
        (value) => new Blob([tableTSV(value)], { type: tsv }),
      );
  }
  await navigator.clipboard.write([new ClipboardItem(formats)]);
}
