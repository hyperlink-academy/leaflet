// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { ViewportSizeLayout } from "./ViewportSizeLayout";

vi.mock("src/utils/isDevice", () => ({ isIOS: () => true }));

test("tracks iOS viewport panning while the keyboard is open", async () => {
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
    expect(layout.style.top).toBe("235px");
    expect(layout.style.height).toBe("520px");

    await act(async () => {
      viewport.height = 820;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(layout.style.top).toBe("");
    expect(layout.style.position).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
