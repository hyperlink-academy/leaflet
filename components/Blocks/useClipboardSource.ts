import { useMemo } from "react";
import { useLeafletPublicationData } from "components/PageSWRDataProvider";
import { getDocumentURL } from "src/utils/getPublicationURL";
import { getDocumentPages } from "src/utils/normalizeRecords";
import type { ClipboardSource } from "src/utils/copySelection";

export function useClipboardSource(): ClipboardSource {
  const { data, normalizedDocument } = useLeafletPublicationData();
  const publication = data?.publications;
  const documentURI = data?.documents?.uri;
  return useMemo(() => {
    const pages = new Set(
      normalizedDocument
        ? getDocumentPages(normalizedDocument)?.flatMap((page) =>
            "id" in page && typeof page.id === "string" ? [page.id] : [],
          )
        : [],
    );
    return {
      publication: publication?.uri,
      publishedPageURL: (id: string) => {
        if (!normalizedDocument || !documentURI || !pages.has(id)) return;
        try {
          const url = getDocumentURL(
            normalizedDocument,
            documentURI,
            publication,
          );
          const pageURL = new URL(url, window.location.origin);
          pageURL.searchParams.set("page", id);
          return pageURL.href;
        } catch {}
      },
    };
  }, [publication, normalizedDocument, documentURI]);
}
