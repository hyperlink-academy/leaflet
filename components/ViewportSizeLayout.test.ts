// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { ViewportSizeLayout } from "./ViewportSizeLayout";

vi.mock("src/utils/isDevice", () => ({ isIOS: () => true }));

test("fits the iOS viewport when the keyboard opens at normal and zoomed scales", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const viewport = Object.assign(new EventTarget(), {
    width: 390,
    height: 820,
    offsetTop: 0,
    scale: 1,
  });
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 820);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(createElement(ViewportSizeLayout, { children: "Editor" })),
    );
    const layout = host.firstElementChild as HTMLElement;
    await act(async () => {
      viewport.height = 510;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(layout.style.height).toBe("520px");
    await act(async () => {
      viewport.offsetTop = 235;
      viewport.dispatchEvent(new Event("scroll"));
    });
    expect(layout.style.top).toBe("");
    expect(layout.style.height).toBe("755px");

    await act(async () => {
      viewport.scale = 1.5;
      viewport.height = 540;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(layout.style.height).toBe("550px");

    await act(async () => {
      viewport.height = 340;
      viewport.offsetTop = 260;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(layout.style.height).toBe("350px");
    expect(layout.style.top).toBe("");

    await act(async () => {
      viewport.height = 820;
      viewport.scale = 1;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(layout.style.height).toContain("safe-area-inset-top");
    expect(layout.style.top).toBe("");
    expect(layout.style.position).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
