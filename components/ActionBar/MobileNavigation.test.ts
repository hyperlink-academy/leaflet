// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { MobileNavigation } from "./MobileNavigation";

vi.mock("src/utils/isDevice", () => ({ isIOS: () => true }));
vi.mock("src/hooks/isMobile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("src/hooks/isMobile")>()),
  useIsMobile: () => true,
}));
vi.mock("./Sidebar", () => ({ useSidebarStore: () => () => {} }));
vi.mock("components/Pages/useCardBorderHidden", () => ({
  useCardBorderHidden: () => false,
}));
vi.mock("components/IdentityProvider", () => ({
  useIdentityData: () => ({ identity: null }),
}));
vi.mock(
  "app/(app)/(identity)/(home-pages)/(writer)/home/Tutorial/TutorialNavTooltip",
  () => ({
    TutorialNavTooltip: (props: { children: React.ReactNode }) =>
      props.children,
    useTutorialNavTour: () => false,
  }),
);

test("keeps the search bar above the iOS keyboard", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const viewport = Object.assign(new EventTarget(), {
    width: 390,
    height: 820,
    offsetTop: 0,
    scale: 1,
  });
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 820);
  const setViewport = (height: number, offsetTop: number) =>
    act(async () => {
      Object.assign(viewport, { height, offsetTop });
      viewport.dispatchEvent(new Event("resize"));
    });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        createElement(MobileNavigation, {
          pageTitle: "Home",
          hasSearch: true,
          controls: createElement("input"),
        }),
      ),
    );
    const bar = () => host.querySelector<HTMLElement>(".mobilePageFooter")!;

    await setViewport(510, 0);
    expect(bar().style.bottom).toBe("");
    await setViewport(820, 0);

    await act(async () => host.querySelectorAll("button")[1].click());
    expect(host.querySelector("input")).not.toBeNull();
    expect(bar().style.bottom).toBe("");

    await setViewport(510, 0);
    expect(bar().style.bottom).toBe("318px");
    await setViewport(510, 200);
    expect(bar().style.bottom).toBe("118px");
    await setViewport(820, 0);
    expect(bar().style.bottom).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
