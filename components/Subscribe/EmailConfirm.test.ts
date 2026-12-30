// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { EmailConfirm } from "./EmailSubscribe";

vi.mock("src/utils/isDevice", () => ({ isIOS: () => true }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("actions/publications/subscribeEmail", () => ({}));
vi.mock("actions/publications/subscribeToPublication", () => ({}));
vi.mock("components/IdentityProvider", () => ({}));
vi.mock("components/OAuthError", () => ({}));
vi.mock("components/Toast", () => ({}));
vi.mock("src/utils/useRecordFromDid", () => ({}));
vi.mock("./SubscribeButton", () => ({}));
vi.mock("supabase/serverClient", () => ({ supabaseServerClient: {} }));
vi.mock("./viewerSubscription", () => ({}));

let host: HTMLElement;
let root: Root;
let inputs: HTMLInputElement[];
const onSubmit = vi.fn();

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onSubmit.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(EmailConfirm, {
        emailValue: "a@example.com",
        onSubmit,
        onBack: () => {},
      }),
    ),
  );
  inputs = [
    ...host.querySelectorAll<HTMLInputElement>("input:not([type=hidden])"),
  ];
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const press = async (type: string, input: HTMLInputElement) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true });
  await act(async () => input.dispatchEvent(event));
  return event;
};
const tap = async (input: HTMLInputElement) => {
  await press("pointerdown", input);
  await press("mousedown", input);
};
const enter = (value: string) =>
  act(async () => {
    const input = document.activeElement as HTMLInputElement;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
const type = async (code: string) => {
  for (const char of code) await enter(char);
};
const values = () => inputs.map((input) => input.value).join("");

test("focuses on mousedown rather than pointerdown on iOS", async () => {
  const pointerDown = await press("pointerdown", inputs[0]);
  expect(inputs).not.toContain(document.activeElement);
  expect(pointerDown.defaultPrevented).toBe(false);
  await press("mousedown", inputs[0]);
  expect(document.activeElement).toBe(inputs[0]);
});

test("a tap past the first empty box starts there and submits only a full code", async () => {
  await tap(inputs[5]);
  expect(document.activeElement).toBe(inputs[0]);
  await type("A3fB1");
  expect(values()).toBe("A3fB1");
  expect(onSubmit).not.toHaveBeenCalled();
  await type("9");
  expect(onSubmit.mock.calls).toEqual([["A3fB19"]]);
});

test("a tap on a filled box edits that box", async () => {
  await tap(inputs[0]);
  await type("A3f");
  await tap(inputs[1]);
  expect(document.activeElement).toBe(inputs[1]);
  await tap(inputs[4]);
  expect(document.activeElement).toBe(inputs[3]);
});

test("does not submit a code with gaps when a later box is focused directly", async () => {
  await act(async () => inputs[2].focus());
  await type("A3fB");
  expect(onSubmit).not.toHaveBeenCalled();
});

test("submits a pasted code once", async () => {
  await tap(inputs[0]);
  const paste = Object.assign(
    new Event("paste", { bubbles: true, cancelable: true }),
    { clipboardData: { getData: () => "A3fB19" } },
  );
  await act(async () => inputs[0].dispatchEvent(paste));
  expect(values()).toBe("A3fB19");
  expect(onSubmit.mock.calls).toEqual([["A3fB19"]]);
});

test("submits an autofilled code once", async () => {
  await tap(inputs[0]);
  await enter("A3fB19");
  expect(values()).toBe("A3fB19");
  expect(onSubmit.mock.calls).toEqual([["A3fB19"]]);
});
