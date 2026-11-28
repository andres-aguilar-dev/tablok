import { type RefObject, useEffect, useRef } from "react";

import type { Point } from "../../lib/diagram";

/** The pointer must move this far (in screen pixels) before a press on a table becomes a drag */
export const DRAG_THRESHOLD = 4;

type Handlers = {
  /** Where the table is, in canvas pixels */
  position: (name: string) => Point | undefined;
  /** The current zoom, to turn the pointer's moves into canvas pixels */
  scale: () => number;
  onMove: (name: string, to: Point) => void;
  onDrop: (name: string, to: Point) => void;
  /** The drag was interrupted (the system took the pointer): the table goes back */
  onCancel: () => void;
  /** A press without a drag on a table's header */
  onHeaderClick: (name: string) => void;
};

/**
 * Drags the tables of the canvas (elements with `data-table="<name>"`, their header marked
 * `data-header`). Controls inside a table marked `data-no-drag` keep their own clicks.
 */
export function useTableDrag(layerRef: RefObject<HTMLElement | null>, handlers: Handlers) {
  // The latest callbacks, without re-adding the listener on every render
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      const box = target.closest<HTMLElement>("[data-table]");
      const name = box?.dataset.table;
      if (event.button !== 0 || !box || name === undefined || target.closest("[data-no-drag]")) return;
      const origin = latest.current.position(name);
      if (!origin) return;
      const onHeader = Boolean(target.closest("[data-header]"));
      const start = { x: event.clientX, y: event.clientY };
      let dragging = false;
      box.setPointerCapture(event.pointerId);

      // Each move adds the pointer's step at the zoom of the moment, so zooming mid-drag doesn't jump
      const at = { ...origin };
      let last = start;
      const follow = (moved: PointerEvent) => {
        const scale = latest.current.scale();
        at.x += (moved.clientX - last.x) / scale;
        at.y += (moved.clientY - last.y) / scale;
        last = { x: moved.clientX, y: moved.clientY };
      };
      const onPointerMove = (moved: PointerEvent) => {
        dragging ||= Math.hypot(moved.clientX - start.x, moved.clientY - start.y) >= DRAG_THRESHOLD;
        if (!dragging) return;
        follow(moved);
        latest.current.onMove(name, { ...at });
      };
      const onPointerUp = (released: PointerEvent) => {
        box.removeEventListener("pointermove", onPointerMove);
        box.removeEventListener("pointerup", onPointerUp);
        box.removeEventListener("pointercancel", onPointerUp);
        if (released.type === "pointercancel") {
          if (dragging) latest.current.onCancel();
        } else if (dragging) {
          follow(released);
          latest.current.onDrop(name, { ...at });
        } else if (onHeader) latest.current.onHeaderClick(name);
      };
      box.addEventListener("pointermove", onPointerMove);
      box.addEventListener("pointerup", onPointerUp);
      box.addEventListener("pointercancel", onPointerUp);
    };
    layer.addEventListener("pointerdown", onPointerDown);
    return () => layer.removeEventListener("pointerdown", onPointerDown);
  }, [layerRef]);
}
