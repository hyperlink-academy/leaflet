"use client";
import { useEffect, useState } from "react";
import { isIOS } from "src/utils/isDevice";

type VisualViewportState = {
  width: number;
  height: number;
  offsetTop: number;
  difference: number;
  scale: number;
};

function getVisualViewport(): VisualViewportState {
  if (typeof window === "undefined") {
    return { width: 0, height: 0, offsetTop: 0, difference: 0, scale: 1 };
  }
  const { visualViewport } = window;
  let height = visualViewport?.height || window.innerHeight;
  return {
    width: visualViewport?.width || window.innerWidth,
    height,
    offsetTop: visualViewport?.offsetTop || 0,
    difference: window.innerHeight - height,
    scale: visualViewport?.scale ?? 1,
  };
}

export function useVisualViewport(): VisualViewportState {
  let [state, setState] = useState(getVisualViewport);

  useEffect(() => {
    let update = () => {
      setState((prev) => {
        let next = getVisualViewport();
        if (
          prev.width === next.width &&
          prev.height === next.height &&
          prev.offsetTop === next.offsetTop &&
          prev.difference === next.difference &&
          prev.scale === next.scale
        ) {
          return prev;
        }
        return next;
      });
    };

    const viewport = window.visualViewport;
    window.addEventListener("resize", update);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    update();
    return () => {
      window.removeEventListener("resize", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
    };
  }, []);

  return state;
}

export function ViewportSizeLayout(props: { children: React.ReactNode }) {
  let { height, difference, offsetTop, scale } = useVisualViewport();
  const resized = isIOS() && difference > 0 && height > 0;
  // Safari can pan the visual viewport to a focused input without resizing it.
  const pan = resized && scale === 1 ? Math.max(0, offsetTop) : 0;
  return (
    <div
      className="viewportSizeLayout"
      style={{
        height: resized ? height + 10 : "calc(100% + env(safe-area-inset-top))",
        position: pan ? "relative" : undefined,
        top: pan || undefined,
      }}
    >
      {props.children}
    </div>
  );
}
