import { useLayoutEffect, useMemo, useRef } from "react";

import {
  BOX,
  type DiagramLayout,
  hitTable,
  type Link,
  type PlacedTable,
  type Point,
  type TableHit,
  zoneAreas,
} from "../../lib/diagram";
import { type DiagramTheme, type LinePaths, linesPath, paintDiagram } from "./paintDiagram";
import type { DiagramView } from "./useDiagramView";

/** The pointer must move this far (in screen pixels) before a press becomes a drag */
const DRAG_THRESHOLD = 4;

type Press = {
  start: Point;
  last: Point;
  moved: boolean;
  /** The table pressed (dragged once it moves), or none: the canvas is panned */
  hit: TableHit | null;
};

const touches = (name: string | null) => (link: Link) =>
  name !== null && (link.key.table === name || link.key.refTable === name);

/**
 * The diagram's canvas. Pressing a table and moving drags it; a click on a header selects it (another
 * click, or a click on the empty canvas, clears it); pressing elsewhere pans. Everything is painted
 * by `paintDiagram`, once per frame at most.
 */
export function DiagramCanvas({
  view,
  layout,
  theme,
  selected,
  onSelect,
  onMenu,
  preview,
  onDrop,
}: {
  view: DiagramView;
  layout: DiagramLayout | undefined;
  theme: DiagramTheme;
  selected: string | null;
  onSelect: (name: string | null) => void;
  /** The ⋯ button of a table, at its place on screen */
  onMenu: (name: string, anchor: DOMRect) => void;
  /** A dragged table's lines, from where it is now */
  preview: (name: string, at: Point) => Link[];
  /** A table was dropped: it's shown there until `done` is called (once its lines are routed) */
  onDrop: (name: string, at: Point, done: () => void) => void;
}) {
  const { canvasRef, invalidate } = view;
  const drag = useRef<{ name: string; at: Point } | null>(null);
  const hovered = useRef<string | null>(null);
  const press = useRef<Press | null>(null);

  const zones = useMemo(() => (layout ? zoneAreas(layout.tables) : []), [layout]);
  // The lines as paths, built again only when the layout, the selection or the dragged table change
  const paths = useRef<{ key: unknown[]; value: Omit<LinePaths, "preview"> } | null>(null);
  const linePaths = (links: Link[], dragged: string | null) => {
    const key = [links, selected, dragged];
    if (!paths.current || paths.current.key.some((part, i) => part !== key[i])) {
      const shown = links.filter((link) => !touches(dragged)(link));
      paths.current = {
        key,
        value: {
          normal: linesPath(shown.filter((link) => !touches(selected)(link))),
          accent: linesPath(shown.filter(touches(selected))),
        },
      };
    }
    return paths.current.value;
  };

  /** The tables as painted: the dragged one where the pointer has it */
  const shownTables = (): PlacedTable[] => {
    const tables = layout?.tables ?? [];
    const dragged = drag.current;
    return dragged
      ? tables.map((table) => (table.name === dragged.name ? { ...table, ...dragged.at } : table))
      : tables;
  };

  // The latest props for the painter, which runs outside React's renders
  view.paint.current = () => {
    const canvas = canvasRef.current;
    // Nothing to paint in a hidden tab (no size); opaque, as every frame paints the background
    if (!canvas?.width || !canvas.height) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;
    const dragged = drag.current;
    const lines = linePaths(layout?.links ?? [], dragged?.name ?? null);
    const scene = {
      tables: shownTables(),
      zones,
      lines: { ...lines, preview: dragged ? linesPath(preview(dragged.name, dragged.at)) : null },
      selected,
      hovered: hovered.current,
      theme,
    };
    const size = { width: canvas.clientWidth, height: canvas.clientHeight };
    paintDiagram(ctx, scene, view.view.current, size, canvas.width / Math.max(size.width, 1));
  };
  useLayoutEffect(invalidate);

  // The canvas' pixels follow its size and the screen's density (the window may move to another screen)
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
      // Resizing clears it: painted again now, not a frame later
      view.paint.current();
    };
    let density: MediaQueryList | null = null;
    const watchDensity = () => {
      density?.removeEventListener("change", onDensity);
      density = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      density.addEventListener("change", onDensity);
    };
    const onDensity = () => {
      resize();
      watchDensity();
    };
    watchDensity();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      density?.removeEventListener("change", onDensity);
    };
  }, [canvasRef, view.paint]);

  /** The ⋯ button of a table, on screen */
  const menuRect = (table: PlacedTable) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const { x, y, scale } = view.view.current;
    const size = BOX.menuSize * scale;
    const left = (rect?.left ?? 0) + x + table.x * scale;
    return new DOMRect(
      left,
      (rect?.top ?? 0) + y + table.y * scale + (BOX.headerHeight * scale - size) / 2,
      size,
      size,
    );
  };

  const hitAt = (event: React.PointerEvent) =>
    layout ? hitTable(shownTables(), view.toCanvas(event.clientX, event.clientY)) : null;

  const hover = (hit: TableHit | null) => {
    const name = hit?.table.name ?? null;
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.style.cursor = hit?.part === "menu" ? "pointer" : "";
      // The full name of a table whose header cuts it, like a tooltip
      canvas.title = hit?.part === "header" ? hit.table.name : "";
    }
    if (name === hovered.current) return;
    hovered.current = name;
    invalidate();
  };

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 size-full cursor-grab touch-none active:cursor-grabbing"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const hit = hitAt(event);
        if (hit?.part === "menu") {
          onMenu(hit.table.name, menuRect(hit.table));
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        const at = { x: event.clientX, y: event.clientY };
        press.current = { start: at, last: at, moved: false, hit };
      }}
      onPointerMove={(event) => {
        const current = press.current;
        if (!current) return hover(hitAt(event));
        current.moved ||=
          Math.hypot(event.clientX - current.start.x, event.clientY - current.start.y) >= DRAG_THRESHOLD;
        if (!current.moved) return;
        const [dx, dy] = [event.clientX - current.last.x, event.clientY - current.last.y];
        current.last = { x: event.clientX, y: event.clientY };
        if (!current.hit) return view.panBy(dx, dy);
        // Each step at the zoom of the moment, so zooming mid-drag doesn't make the table jump
        const { scale } = view.view.current;
        const { name } = current.hit.table;
        const from = drag.current?.name === name ? drag.current.at : current.hit.table;
        drag.current = { name, at: { x: from.x + dx / scale, y: from.y + dy / scale } };
        invalidate();
      }}
      onPointerUp={() => {
        const current = press.current;
        press.current = null;
        if (!current) return;
        const dragged = drag.current;
        if (current.hit && current.moved && dragged) {
          onDrop(dragged.name, dragged.at, () => {
            drag.current = null;
            invalidate();
          });
        } else if (!current.moved) {
          const name = current.hit?.part === "header" ? current.hit.table.name : null;
          if (!current.hit || name) onSelect(name === selected ? null : name);
        }
      }}
      onPointerCancel={() => {
        // The system took the pointer: a dragged table goes back
        press.current = null;
        drag.current = null;
        invalidate();
      }}
      onPointerLeave={() => !press.current && hover(null)}
    />
  );
}
