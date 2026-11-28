import { useCallback, useEffect, useRef } from "react";

import { GRID_SIZE, type Rect } from "../../lib/diagram";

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

/** Zoomed out, the dots are spaced twice as far each time they'd get closer than this */
const MIN_GRID_GAP = 12;
/** The dot layer overflows the viewport by the widest spacing, so moving it never shows an edge */
export const GRID_OVERFLOW = GRID_SIZE * ZOOM.max;

/** Below this zoom the columns are unreadable: they aren't painted (the layer's `data-detail="low"`) */
const DETAIL_MIN_ZOOM = 0.4;

const clampZoom = (scale: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, scale));

/** `value` modulo `size`, always positive */
const wrap = (value: number, size: number) => ((value % size) + size) % size;

/**
 * An endless canvas: dragging or scrolling moves it, pinching or ⌘/Ctrl + wheel zooms around the
 * pointer. The view is written straight to the DOM once per frame, only as transforms (no re-render,
 * no repaint), so it stays smooth on big diagrams.
 */
export function usePanZoom() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const view = useRef({ x: 0, y: 0, scale: 1 });
  const frame = useRef(0);
  const gridGap = useRef(0);

  const apply = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const { x, y, scale } = view.current;
      const layer = layerRef.current;
      if (layer) {
        layer.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
        const detail = scale < DETAIL_MIN_ZOOM ? "low" : "high";
        if (layer.dataset.detail !== detail) layer.dataset.detail = detail;
      }
      const grid = gridRef.current;
      if (grid) {
        let gap = GRID_SIZE * scale;
        while (gap < MIN_GRID_GAP) gap *= 2;
        // Resizing the dots repaints them: only when the zoom changes
        if (gridGap.current !== gap) {
          gridGap.current = gap;
          grid.style.backgroundSize = `${gap}px ${gap}px`;
        }
        // Moved by less than a spacing: the dots look the same as if it scrolled forever
        grid.style.transform = `translate3d(${wrap(x + GRID_OVERFLOW, gap)}px, ${wrap(y + GRID_OVERFLOW, gap)}px, 0)`;
      }
    });
  }, []);

  /** Zooms by `factor` keeping the point (`x`, `y`) of the viewport in place; the center without one */
  const zoomBy = useCallback(
    (factor: number, at?: { x: number; y: number }) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const { x, y, scale } = view.current;
      const next = clampZoom(scale * factor);
      const point = at ?? { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
      const ratio = next / scale;
      view.current = { x: point.x - (point.x - x) * ratio, y: point.y - (point.y - y) * ratio, scale: next };
      apply();
    },
    [apply],
  );

  /** Shows the whole `area` of the canvas; false while the viewport has no size (hidden tab) */
  const fitView = useCallback(
    ({ x, y, width, height }: Rect) => {
      const viewport = viewportRef.current;
      if (!viewport?.clientWidth || !viewport.clientHeight) return false;
      const { clientWidth, clientHeight } = viewport;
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
      apply();
      return true;
    },
    [apply],
  );

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    apply();
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = viewport.getBoundingClientRect();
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
      } else {
        view.current.x -= event.deltaX;
        view.current.y -= event.deltaY;
        apply();
      }
    };

    let drag: { x: number; y: number } | null = null;
    const onPointerDown = (event: PointerEvent) => {
      // Tables are dragged themselves, not the canvas under them
      if (event.button !== 0 || (event.target as Element).closest("[data-table]")) return;
      drag = { x: event.clientX, y: event.clientY };
      viewport.setPointerCapture(event.pointerId);
      viewport.style.cursor = "grabbing";
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag) return;
      view.current.x += event.clientX - drag.x;
      view.current.y += event.clientY - drag.y;
      drag = { x: event.clientX, y: event.clientY };
      apply();
    };
    const onPointerUp = () => {
      drag = null;
      viewport.style.cursor = "";
    };

    const gestures = ["gesturestart", "gesturechange", "gestureend"];
    for (const type of gestures) viewport.addEventListener(type, onGesture);
    viewport.addEventListener("wheel", onWheel, { passive: false });
    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("pointermove", onPointerMove);
    viewport.addEventListener("pointerup", onPointerUp);
    viewport.addEventListener("pointercancel", onPointerUp);
    return () => {
      // A pending frame is dropped: the next `apply` must be able to ask for another one
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      for (const type of gestures) viewport.removeEventListener(type, onGesture);
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("pointermove", onPointerMove);
      viewport.removeEventListener("pointerup", onPointerUp);
      viewport.removeEventListener("pointercancel", onPointerUp);
    };
  }, [apply, zoomBy]);

  return {
    viewportRef,
    gridRef,
    layerRef,
    fitView,
    /** The current zoom, to turn pointer moves into canvas distances */
    scale: () => view.current.scale,
    zoomIn: () => zoomBy(ZOOM.step),
    zoomOut: () => zoomBy(1 / ZOOM.step),
  };
}
