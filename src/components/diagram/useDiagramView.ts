import { useCallback, useEffect, useRef } from "react";

import type { Point, Rect } from "../../lib/diagram";
import type { View } from "./paintDiagram";

const ZOOM = {
  min: 0.1,
  max: 2,
  /** A fitted diagram is never blown up past its real size */
  fitMax: 1,
  /** Zoom change per pixel of wheel or pinch */
  wheelSpeed: 0.01,
  /** A mouse wheel notch is ~100 pixels: capped so one notch zooms a step, not a jump */
  maxWheelDelta: 25,
  /** Factor of the zoom in / out buttons */
  step: 1.25,
};

/** Space left around a fitted diagram, in screen pixels */
const FIT_MARGIN = 32;

const clampZoom = (scale: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, scale));

/**
 * Where the canvas looks, and the moves that change it: scrolling pans, pinching or ⌘/Ctrl + wheel
 * zooms around the pointer. A change only asks for one repaint on the next frame (`paint`, set by
 * the canvas), however many events arrive in between.
 */
export function useDiagramView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ x: 0, y: 0, scale: 1 });
  const paint = useRef<() => void>(() => {});
  const frame = useRef(0);

  const invalidate = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      paint.current();
    });
  }, []);

  /** The canvas point under a point of the screen */
  const toCanvas = useCallback((clientX: number, clientY: number): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const { x, y, scale } = view.current;
    return { x: (clientX - (rect?.left ?? 0) - x) / scale, y: (clientY - (rect?.top ?? 0) - y) / scale };
  }, []);

  const panBy = useCallback(
    (dx: number, dy: number) => {
      view.current = { ...view.current, x: view.current.x + dx, y: view.current.y + dy };
      invalidate();
    },
    [invalidate],
  );

  /** Zooms by `factor` keeping a point of the canvas element in place; its center without one */
  const zoomBy = useCallback(
    (factor: number, at?: Point) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const { x, y, scale } = view.current;
      const next = clampZoom(scale * factor);
      const point = at ?? { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
      const ratio = next / scale;
      view.current = { x: point.x - (point.x - x) * ratio, y: point.y - (point.y - y) * ratio, scale: next };
      invalidate();
    },
    [invalidate],
  );

  /** Shows the whole `area` of the canvas; false while the canvas has no size (hidden tab) */
  const fitView = useCallback(
    ({ x, y, width, height }: Rect) => {
      const canvas = canvasRef.current;
      if (!canvas?.clientWidth || !canvas.clientHeight) return false;
      const { clientWidth, clientHeight } = canvas;
      const scale = clampZoom(
        Math.min(
          (clientWidth - 2 * FIT_MARGIN) / Math.max(width, 1),
          (clientHeight - 2 * FIT_MARGIN) / Math.max(height, 1),
          ZOOM.fitMax,
        ),
      );
      view.current = {
        x: (clientWidth - width * scale) / 2 - x * scale,
        y: (clientHeight - height * scale) / 2 - y * scale,
        scale,
      };
      invalidate();
      return true;
    },
    [invalidate],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    // WebKit (the macOS webview) reports trackpad pinches as gesture events with the total scale
    let gesture: { scale: number } | null = null;
    const onGesture = (event: Event) => {
      event.preventDefault();
      const { scale, clientX, clientY, type } = event as Event & { scale: number; clientX: number; clientY: number };
      if (type === "gestureend") gesture = null;
      else if (type === "gesturestart") gesture = { scale };
      else if (gesture) {
        zoomBy(scale / gesture.scale, local({ clientX, clientY }));
        gesture.scale = scale;
      }
    };

    // Other webviews report pinches as wheel events with ctrlKey; two-finger scrolls as plain ones
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        if (gesture) return;
        const delta = Math.max(-ZOOM.maxWheelDelta, Math.min(ZOOM.maxWheelDelta, event.deltaY));
        zoomBy(Math.exp(-delta * ZOOM.wheelSpeed), local(event));
      } else panBy(-event.deltaX, -event.deltaY);
    };

    const gestures = ["gesturestart", "gesturechange", "gestureend"];
    for (const type of gestures) canvas.addEventListener(type, onGesture);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      // A pending frame is dropped: the next change must be able to ask for another one
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      for (const type of gestures) canvas.removeEventListener(type, onGesture);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [panBy, zoomBy]);

  return {
    canvasRef,
    view,
    paint,
    invalidate,
    toCanvas,
    panBy,
    fitView,
    zoomIn: () => zoomBy(ZOOM.step),
    zoomOut: () => zoomBy(1 / ZOOM.step),
  };
}

export type DiagramView = ReturnType<typeof useDiagramView>;
