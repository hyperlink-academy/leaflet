import { isIOS } from "./isDevice";

export function onMouseDown(e: React.MouseEvent<HTMLInputElement>) {
  if (!isIOS()) return;
  e.preventDefault();
  let target = e.currentTarget;
  target.style.transform = "translateY(-2000px)";
  if (target.type === "text") target.setSelectionRange(0, target.value.length);
  target.focus();
  requestAnimationFrame(() => {
    target.style.transform = "";
  });
}

// Focusing on pointerdown opens the iOS keyboard mid-tap; the page pans, the tap
// ends off its target, and the input loses focus. Radix skips its own pointerdown
// focus when the React event reads as prevented. Only the React event is marked,
// because preventing the native one would suppress the mousedown that focuses.
export function skipRadixPointerDownFocus(
  e: React.PointerEvent<HTMLInputElement>,
) {
  if (isIOS()) e.defaultPrevented = true;
}
