// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { DraftList } from "./DraftList";

const draft = (
  title: string,
  extra: { archived?: boolean; due?: boolean },
) => ({
  leaflet: title,
  title,
  _raw: { archived: !!extra.archived },
  permission_tokens: {
    id: title,
    root_entity: title,
    publication_scheduled_posts: extra.due ? { id: title } : null,
  },
});

vi.mock("./PublicationSWRProvider", () => ({
  usePublicationData: () => ({
    data: {
      publication: { identity_did: "did:plc:me", uri: "at://pub" },
      documents: [],
      drafts: [
        draft("Otter notes", {}),
        draft("Beaver notes", {}),
        draft("Old otter", { archived: true }),
        draft("Otter launch", { due: true }),
      ],
    },
  }),
  useNormalizedPublicationRecord: () => ({}),
}));
vi.mock("components/IdentityProvider", () => ({
  useIdentityData: () => ({ identity: { atp_did: "did:plc:me" } }),
}));
vi.mock("components/PageLayouts/dashboardState", () => ({
  useDashboardState: () => ({ filter: {} }),
}));
vi.mock("./ScheduledPostsList", () => ({ ScheduledPostsList: () => null }));
vi.mock("./NewDraftButton", () => ({ NewDraftButton: () => null }));
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/LeafletList/LeafletListItem",
  () => ({ LeafletListItem: () => null }),
);
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/LeafletList/LeafletCardReplicache",
  () => ({ LeafletCardReplicache: () => null, EAGERLY_VISIBLE_CARDS: 0 }),
);
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/HomeEmpty/HomeEmpty",
  () => ({ HomeEmptyState: () => null }),
);
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/Actions/CreateNewButton",
  () => ({ CreateNewLeafletButton: () => null }),
);
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/Tutorial/TutorialBanner",
  () => ({ TutorialBanner: () => null }),
);
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/Tutorial/TutorialTakeover",
  () => ({ TutorialTakeover: () => null }),
);
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/Tutorial/useTutorial",
  () => ({ useTutorial: () => ({}) }),
);
vi.mock("components/PageLayouts/DashboardPageLayout", () => ({
  DashboardPageLayout: () => null,
}));
vi.mock("components/PageLayouts/PageSearch", () => ({
  PageSearch: () => null,
}));
vi.mock("components/PageSWRDataProvider", () => ({
  StaticLeafletDataContext: () => null,
}));
vi.mock("components/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("src/replicache", () => ({ useEntity: () => null }));

test("counts scheduled and unscheduled drafts, not hidden archived ones", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (searchValue: string) =>
    act(async () =>
      root.render(
        createElement(DraftList, {
          searchValue,
          clearSearch: () => {},
          showPageBackground: false,
        }),
      ),
    );
  const status = () => host.querySelector('[role="status"]')!.textContent;
  try {
    await render("");
    expect(status()).toBe("");
    await render(" otter ");
    expect(status()).toBe("2 of 3 drafts");
    await render("zebra");
    expect(status()).toBe("0 of 3 drafts");
    expect(host.textContent).toContain("No drafts match your search.");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
