// @vitest-environment jsdom
import * as OneTimePasswordField from "@radix-ui/react-one-time-password-field";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { onMouseDown, skipRadixPointerDownFocus } from "./iosInputMouseDown";

vi.mock("src/utils/isDevice", () => ({ isIOS: () => true }));

test("focuses a code input on mousedown rather than pointerdown on iOS", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        createElement(
          OneTimePasswordField.Root,
          null,
          createElement(OneTimePasswordField.Input, {
            onPointerDown: skipRadixPointerDownFocus,
            onMouseDown,
          }),
        ),
      ),
    );
    const input = host.querySelector("input")!;
    const pointerDown = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
    });
    await act(async () => input.dispatchEvent(pointerDown));
    expect(document.activeElement).not.toBe(input);
    expect(pointerDown.defaultPrevented).toBe(false);

    await act(async () =>
      input.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
      ),
    );
    expect(document.activeElement).toBe(input);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("moves to the next code input after each typed character", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        createElement(
          OneTimePasswordField.Root,
          { validationType: "alphanumeric" },
          ...["a", "b", "c"].map((key) =>
            createElement(OneTimePasswordField.Input, { key }),
          ),
        ),
      ),
    );
    const inputs = [...host.querySelectorAll("input")];
    await act(async () => inputs[0].focus());
    for (const char of ["A", "3", "f"]) {
      const input = document.activeElement as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(input, char);
        input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      });
    }
    expect(inputs.map((input) => input.value)).toEqual(["A", "3", "f"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
