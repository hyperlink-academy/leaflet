import { isUrl } from "src/utils/isURL";

export function linkHostname(url: string) {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

export function normalizeLinkUrl(input: string): string | null {
  let url = input.trim();
  if (!isUrl(url)) return null;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  try {
    new URL(url);
  } catch {
    return null;
  }
  return url;
}

type LinkCardFields = { url: string; title: string; description: string };

// `draft` holds only the fields the user touched, so saving can't revert a
// collaborator's edit to another field. Returns null when the drafted URL is
// invalid.
export function linkCardChanges(
  current: LinkCardFields,
  draft: Partial<LinkCardFields>,
): Partial<LinkCardFields> | null {
  let url = current.url;
  if (draft.url !== undefined && draft.url.trim() !== current.url) {
    let normalized = normalizeLinkUrl(draft.url);
    if (normalized === null) return null;
    url = normalized;
  }

  let title = (draft.title ?? current.title).trim();
  let isUntouchedHostname =
    draft.title === undefined && title === linkHostname(current.url);
  if (!title || isUntouchedHostname) title = linkHostname(url);

  let changes: Partial<LinkCardFields> = {};
  if (url !== current.url) changes.url = url;
  if (title !== current.title.trim()) changes.title = title;
  if (draft.description !== undefined) {
    let description = draft.description.trim();
    if (description !== current.description) changes.description = description;
  }
  return changes;
}
