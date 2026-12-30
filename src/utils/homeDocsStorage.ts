import type { PermissionToken } from "src/replicache";
import { mutate } from "swr";

type HomeDoc = {
  token: PermissionToken;
  added_at: string;
  hidden?: boolean;
};
type HomeDocsStorage = {
  version: number;
  docs: Array<HomeDoc>;
};
let defaultValue: HomeDocsStorage = {
  version: 1,
  docs: [],
};
const key = "homepageDocs-v1";
let tokenCache = new Map<string, PermissionToken>();
export function getHomeDocs() {
  let homepageDocs: HomeDocsStorage = JSON.parse(
    window.localStorage.getItem(key) || JSON.stringify(defaultValue),
  );
  return homepageDocs.docs.map((d) => {
    let cachedToken = tokenCache.get(d.token.id);
    if (!cachedToken) {
      cachedToken = d.token;
      tokenCache.set(d.token.id, d.token);
    }
    return { ...d, token: cachedToken };
  });
}

// Set when a Bluesky login starts, so the docs made while logged out are
// imported once the session comes back, matching email login, which imports
// them at login. Importing on every visit instead would bring back docs the
// reader has since removed from their home. Expires so an abandoned login
// doesn't import into a later, unrelated session.
const pendingImportKey = "homepageDocs-pending-import";
const PENDING_IMPORT_TTL_MS = 60 * 60 * 1000;

export function markHomeDocsForImport() {
  window.localStorage.setItem(pendingImportKey, String(Date.now()));
}

export function hasPendingHomeDocsImport() {
  let markedAt = Number(window.localStorage.getItem(pendingImportKey));
  if (!markedAt) return false;
  if (Date.now() - markedAt > PENDING_IMPORT_TTL_MS) {
    clearPendingHomeDocsImport();
    return false;
  }
  return true;
}

export function clearPendingHomeDocsImport() {
  window.localStorage.removeItem(pendingImportKey);
}

export function addDocToHome(doc: PermissionToken) {
  let homepageDocs = getHomeDocs();
  if (homepageDocs.find((d) => d.token.id === doc.id)) return;
  homepageDocs.push({ token: doc, added_at: new Date().toISOString() });
  let newValue: HomeDocsStorage = {
    version: 1,
    docs: homepageDocs,
  };
  window.localStorage.setItem(key, JSON.stringify(newValue));
}

export function hideDoc(doc: PermissionToken) {
  let homepageDocs = getHomeDocs();
  let newDocs = homepageDocs.filter((d) => d.token.id !== doc.id);
  newDocs.push({
    token: doc,
    added_at: new Date().toISOString(),
    hidden: true,
  });
  let newValue: HomeDocsStorage = {
    version: 1,
    docs: newDocs,
  };
  window.localStorage.setItem(key, JSON.stringify(newValue));
  mutate("leaflets");
}
