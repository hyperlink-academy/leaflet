// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import PostsPage from "./page";

const publication = {
  uri: "at://did:plc:me/pub.leaflet.publication/p",
  identity_did: "did:plc:me",
  leaflets_in_publications: [],
};
const doc = (rkey: string, title: string, description?: string) => ({
  uri: `at://did:plc:me/pub.leaflet.document/${rkey}`,
  record: { title, description },
});

vi.mock("../PublicationSWRProvider", () => ({
  usePublicationData: () => ({
    data: {
      publication,
      documents: [doc("1", "First"), doc("2", "Second", "about otters")],
    },
  }),
  useNormalizedPublicationRecord: () => null,
}));
vi.mock("components/PageLayouts/DashboardPageLayout", () => ({
  DashboardPageLayout: (props: {
    controls?: React.ReactNode;
    children: React.ReactNode;
  }) => createElement("div", null, props.controls, props.children),
}));
vi.mock("../NewDraftButton", () => ({
  NewDraftButton: () => null,
  NewDraftActionButton: () => null,
}));
vi.mock("components/PageLayouts/dashboardState", () => ({
  useDashboardState: () => ({}),
  useSetDashboardState: () => () => {},
}));
vi.mock("components/Menu", () => ({
  Menu: () => null,
  RadioMenuGroup: () => null,
  RadioMenuItem: () => null,
}));
vi.mock("components/IdentityProvider", () => ({
  useIdentityData: () => ({ identity: null }),
}));
vi.mock("components/PendingPublicationActions", () => ({
  usePendingPublicationActions: () => ({}),
  PendingPublicationActionsCount: () => null,
}));
vi.mock("components/Interactions/InteractionsPreview", () => ({
  InteractionPreview: () => null,
}));
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/LeafletList/LeafletOptions",
  () => ({ LeafletOptions: () => null }),
);
vi.mock("components/PageSWRDataProvider", () => ({
  StaticLeafletDataContext: () => null,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  useParams: () => ({}),
}));

test("searches descriptions, reports the count and clears", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PostsPage)));
    const input = host.querySelector("input")!;
    const titles = () =>
      [...host.querySelectorAll("h3")].map((h) => h.textContent);
    const status = () => host.querySelector('[role="status"]')!.textContent;
    const type = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => vi.advanceTimersByTime(200));
    };
    const clear = () =>
      [...host.querySelectorAll("button")].find(
        (b) => b.textContent === "Clear",
      );

    expect(status()).toBe("");
    await type("otters");
    expect(titles()).toEqual(["Second"]);
    expect(status()).toBe("1 of 2 posts");

    await type("nothing");
    expect(titles()).toEqual([]);
    expect(host.textContent).toContain("No posts match your search.");

    await act(async () => clear()!.click());
    expect(input.value).toBe("");
    expect(titles()).toHaveLength(2);
    expect(clear()).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
