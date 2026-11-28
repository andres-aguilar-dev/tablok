// A diagram the user rearranged: what is saved of it, how it comes back (even if the schema changed
// since), and the edits (moving a table, coloring its header), each giving a new layout for undo.
import type { SchemaGraph } from "../api/api";
import {
  type DiagramLayout,
  drawableKeys,
  GRID_SIZE,
  grow,
  type Key,
  type Link,
  linkEnds,
  linkId,
  type Measure,
  type PlacedTable,
  type Point,
  type Rect,
  ROUTE_OPTIONS,
  tableBoxes,
} from "./diagram";
import { createRouter, elbow } from "./diagramRouter";

/** Saved per schema: where each table is, its zone and header color, and each line's path */
export type DiagramDoc = {
  version: 1;
  tables: Record<string, { x: number; y: number; zone: number; color?: string }>;
  links: Record<string, Point[]>;
};

/** Gap kept between a moved table and the others; lines fit through it */
const TABLE_GAP = 2 * ROUTE_OPTIONS.clearance;
/** How far (in grid steps) a dropped table may be pushed to find a free spot */
const MAX_PUSH = 40;

export function docOf({ tables, links }: DiagramLayout): DiagramDoc {
  return {
    version: 1,
    tables: Object.fromEntries(tables.map(({ name, x, y, zone, color }) => [name, { x, y, zone, color }])),
    links: Object.fromEntries(links.map(({ id, points }) => [id, points])),
  };
}

export function isDoc(value: unknown): value is DiagramDoc {
  const doc = value as Partial<DiagramDoc> | null;
  return doc?.version === 1 && typeof doc.tables === "object" && typeof doc.links === "object";
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Whether a segment goes through the inside of a box (running along its edge is fine) */
const crosses = (a: Point, b: Point, box: Rect) =>
  Math.max(a.x, b.x) > box.x &&
  Math.min(a.x, b.x) < box.x + box.width &&
  Math.max(a.y, b.y) > box.y &&
  Math.min(a.y, b.y) < box.y + box.height;

/** A saved path still fits: it starts and ends at its rows and goes around every table */
function fits(points: Point[] | undefined, [start, end]: [Point, Point], tables: Rect[]): points is Point[] {
  if (!points || points.length < 2) return false;
  const [first, last] = [points[0], points[points.length - 1]];
  if (first.x !== start.x || first.y !== start.y || last.x !== end.x || last.y !== end.y) return false;
  return points.slice(1).every((b, i) => tables.every((box) => !crosses(points[i], b, box)));
}

function linksOf(keys: Key[], tables: PlacedTable[], reuse: (key: Key, id: string) => Point[] | undefined): Link[] {
  const lines = keys.map((key) => {
    const id = linkId(key.key);
    const ends = linkEnds(key, tables);
    const saved = reuse(key, id);
    return { id, key: key.key, ends, points: fits(saved, ends, tables) ? saved : undefined };
  });
  // The lines to route again share one router, built for all their ends
  const routed = lines.filter((line) => !line.points);
  const route = routed.length
    ? createRouter(
        tables,
        routed.flatMap((line) => line.ends),
        ROUTE_OPTIONS,
      )
    : null;
  return lines.map(({ id, key, ends, points }) => ({ id, key, points: points ?? route?.(...ends) ?? [] }));
}

/**
 * The saved diagram over the current schema: saved tables where they were (pushed off the next one if
 * they grew since), new ones in a column to the right, saved lines that still fit as they were and
 * the others routed again
 */
export function restoreLayout(graph: SchemaGraph, measure: Measure, doc: DiagramDoc): DiagramLayout {
  const tables = tableBoxes(graph, measure);
  // As maps: only the saved entries, never something every object has (a table called `constructor`)
  const savedTables = new Map(Object.entries(doc.tables));
  const savedLinks = new Map(Object.entries(doc.links));
  const settled: PlacedTable[] = [];
  const added: PlacedTable[] = [];
  for (const table of tables) {
    const saved = savedTables.get(table.name);
    if (!saved) {
      added.push(table);
      continue;
    }
    Object.assign(table, saved);
    if (settled.some((other) => overlaps(table, other))) Object.assign(table, freeSpot(table, settled));
    settled.push(table);
  }
  const right = Math.max(0, ...settled.map((table) => table.x + table.width));
  let y = 0;
  for (const table of added) {
    Object.assign(table, { x: right + TABLE_GAP, y });
    y += table.height + TABLE_GAP;
  }
  return { tables, links: linksOf(drawableKeys(graph), tables, (_, id) => savedLinks.get(id)) };
}

const snap = (value: number) => Math.round(value / GRID_SIZE) * GRID_SIZE;

/** The free spot nearest to `wanted` (snapped to the grid), with room around the other tables; none nearby: null */
function freeSpot(wanted: Rect, others: Rect[]): Point | null {
  const start = { x: snap(wanted.x), y: snap(wanted.y) };
  const free = (x: number, y: number) =>
    others.every((other) => !overlaps({ ...wanted, x, y }, grow(other, TABLE_GAP)));
  for (let ring = 0; ring <= MAX_PUSH; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const [x, y] = [start.x + dx * GRID_SIZE, start.y + dy * GRID_SIZE];
        if (free(x, y)) return { x, y };
      }
    }
  }
  return null;
}

/**
 * The table moved to (about) `to`: snapped to the grid and pushed off the others if dropped on them
 * (no room nearby: it stays). Lines that no longer fit (its own, and any it now sits on) are routed
 * again; the rest stay as they were.
 */
export function moveTable(graph: SchemaGraph, layout: DiagramLayout, name: string, to: Point): DiagramLayout {
  const index = layout.tables.findIndex((table) => table.name === name);
  const moved = layout.tables[index];
  if (!moved) return layout;
  const spot = freeSpot(
    { ...moved, ...to },
    layout.tables.filter((_, i) => i !== index),
  );
  if (!spot || (spot.x === moved.x && spot.y === moved.y)) return layout;
  const tables = layout.tables.map((table, i) => (i === index ? { ...table, ...spot } : table));
  const current = new Map(layout.links.map((link) => [link.id, link.points]));
  return { tables, links: linksOf(drawableKeys(graph), tables, (_, id) => current.get(id)) };
}

/** The table's header in `color`, or back to the accent color without one */
export function colorTable(layout: DiagramLayout, name: string, color: string | undefined): DiagramLayout {
  if (layout.tables.find((table) => table.name === name)?.color === color) return layout;
  return { ...layout, tables: layout.tables.map((table) => (table.name === name ? { ...table, color } : table)) };
}

/** While a table is dragged to `at`, its lines as quick elbows (routed properly once it's dropped) */
export function previewLinks(graph: SchemaGraph, layout: DiagramLayout, name: string, at: Point): Link[] {
  const tables = layout.tables.map((table) => (table.name === name ? { ...table, ...at } : table));
  return drawableKeys(graph).flatMap((key) => {
    if (tables[key.from].name !== name && tables[key.to].name !== name) return [];
    const [start, end] = linkEnds(key, tables);
    return [{ id: linkId(key.key), key: key.key, points: elbow(start, end, ROUTE_OPTIONS.clearance) }];
  });
}
