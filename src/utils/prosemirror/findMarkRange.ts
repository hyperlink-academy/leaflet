import { Mark, MarkType, Node } from "prosemirror-model";

export function findMarkRange(
  doc: Node,
  mark: Mark | MarkType,
  from: number,
  to?: number,
) {
  const matches = (candidate: Mark) =>
    mark instanceof Mark ? mark.eq(candidate) : candidate.type === mark;
  let start = from;
  let end = to ?? from;
  let $start = doc.resolve(start);
  let $end = doc.resolve(end);
  while ($start.nodeBefore && $start.nodeBefore.marks.some(matches)) {
    start -= $start.nodeBefore.nodeSize;
    $start = doc.resolve(start);
  }
  while ($end.nodeAfter && $end.nodeAfter.marks.some(matches)) {
    end += $end.nodeAfter.nodeSize;
    $end = doc.resolve(end);
  }
  return { start, end };
}
