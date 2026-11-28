// Schema diagram layout (no DOM): each table becomes a box sized from its text, placed without
// overlaps, and every foreign key a line of horizontal and vertical segments that goes around them
import type { ElkExtendedEdge, ElkNode, ElkPort } from "elkjs/lib/elk-api";

import type { GraphColumn, GraphForeignKey, GraphTable, SchemaGraph } from "../api/api";
import { arrangeZones, type Point } from "./diagramGrid";
import type { Rect } from "./diagramRouter";
import { zonesOf } from "./diagramZones";

export type { Point, Rect };

/**
 * Geometry of a table box, in canvas pixels. The layout and the rendered boxes both read it, so
 * each line meets the box exactly at the middle of its column's row.
 */
export const BOX = {
  headerHeight: 30,
  rowHeight: 24,
  fontSize: 12,
  paddingX: 10,
  /** Room for the key icon before a column's name */
  iconWidth: 18,
  /** Between a column's name and its type */
  gap: 16,
  minWidth: 150,
  /** Longer names are cut with an ellipsis */
  maxWidth: 340,
  /** Spare room, so the canvas and the DOM rounding text differently never cut the longest row */
  slack: 2,
  /** The table's menu button, on the header's left (the same room is kept on its right, to center the name) */
  menuSize: 20,
};

/** Length of the marks at both ends of a line (crow's foot notation) */
export const MARK_LENGTH = 10;

/** How lines are drawn, on screen and in the SVG export */
export const LINE = { width: 1.5, cornerRadius: 8, markHeight: 12 };

/**
 * The end marks, in crow's foot notation, drawn pointing right with their tip (x = MARK_LENGTH) on the
 * table's edge: three prongs on the key's side (many rows), two bars on the referenced side (one row)
 */
export const MARK_STROKES = (() => {
  const [length, span, middle] = [MARK_LENGTH, LINE.markHeight, LINE.markHeight / 2];
  const stem: [Point, Point] = [
    { x: 0, y: middle },
    { x: length, y: middle },
  ];
  const stroke = (x1: number, y1: number, x2: number, y2: number): [Point, Point] => [
    { x: x1, y: y1 },
    { x: x2, y: y2 },
  ];
  return {
    many: [stroke(0, middle, length, 0), stroke(0, middle, length, span), stem],
    one: [stroke(length / 3, 0, length / 3, span), stroke((2 * length) / 3, 0, (2 * length) / 3, span), stem],
  };
})();

/** The marks as SVG paths, for the SVG export's markers */
export const MARKS = {
  many: MARK_STROKES.many.map(([a, b]) => `M ${a.x} ${a.y} L ${b.x} ${b.y}`).join(" "),
  one: MARK_STROKES.one.map(([a, b]) => `M ${a.x} ${a.y} L ${b.x} ${b.y}`).join(" "),
};

/** Corner radius of the boxes and the zones, on screen and in the SVG export */
export const RADIUS = { box: 8, zone: 16 };

/** Font weights of the boxes: column names in regular, the header and key columns in semibold */
export const FONT_WEIGHT = { regular: 400, bold: 600 };

/** The CSS font of a box's text, semibold or regular */
export const boxFont = (bold: boolean, family: string) =>
  `${bold ? FONT_WEIGHT.bold : FONT_WEIGHT.regular} ${BOX.fontSize}px ${family}`;

/** Width of `text` at `BOX.fontSize`, semibold or regular (measured by the caller, which has the font) */
export type Measure = (text: string, bold: boolean) => number;

export type PlacedColumn = GraphColumn & { isForeignKey: boolean };

export type PlacedTable = Rect & {
  name: string;
  columns: PlacedColumn[];
  /** The group of related tables it was laid out with (-1: none, e.g. added to the schema later) */
  zone: number;
  /** Header color chosen by the user; the accent color without one */
  color?: string;
};

/** A foreign key's line: from the row of its first column to the row of the column it references */
export type Link = { id: string; key: GraphForeignKey; points: Point[] };

export type DiagramLayout = { tables: PlacedTable[]; links: Link[] };

/** How visible a zone's area is: the text color at this opacity */
export const ZONE_OPACITY = 0.03;

/** Spacing of the canvas' dots; moved tables snap to it */
export const GRID_SIZE = 20;

/** Free space around and between the boxes */
const SPACING = {
  /** Between boxes of the same column of a zone */
  table: 24,
  /** Between columns of a zone, where its lines run */
  layer: 60,
  lineToTable: 18,
  /** Between parallel lines; also the shortest end segment, so it fits a mark */
  line: MARK_LENGTH + 2,
  /** Between a zone's edge and its tables */
  zonePadding: 20,
  /** Between a zone and the lines passing by it */
  corridor: 24,
};

/** Width / height the grid of zones aims for: about square, a bit wider like a window */
const ASPECT_RATIO = 1.4;

const ZONE_OPTIONS = {
  "elk.algorithm": "layered",
  // A key's table to the left of the table it references
  "elk.direction": "RIGHT",
  "elk.edgeRouting": "ORTHOGONAL",
  // Straight lines first: as few bends as the placement allows
  "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
  "elk.spacing.nodeNode": String(SPACING.table),
  "elk.layered.spacing.nodeNodeBetweenLayers": String(SPACING.layer),
  "elk.spacing.edgeNode": String(SPACING.lineToTable),
  "elk.layered.spacing.edgeNodeBetweenLayers": String(SPACING.lineToTable),
  "elk.spacing.edgeEdge": String(SPACING.line),
  "elk.layered.spacing.edgeEdgeBetweenLayers": String(SPACING.line),
  "elk.spacing.portPort": String(SPACING.line),
  "elk.aspectRatio": String(ASPECT_RATIO),
  "elk.padding": `[top=${SPACING.zonePadding},left=${SPACING.zonePadding},bottom=${SPACING.zonePadding},right=${SPACING.zonePadding}]`,
  // Lines to other zones leave on the right edge and arrive on the left one, wherever ELK sees fit
  "elk.portConstraints": "FIXED_SIDE",
};

type Engine = { layout: (graph: ElkNode) => Promise<ElkNode> };

/** The layout engine's worker didn't start (the tab shows its own message for it) */
export class EngineError extends Error {}

/** ELK in a worker. A worker that fails to load would leave its layouts waiting forever: they fail too. */
async function workerEngine(): Promise<Engine> {
  const [{ default: Elk }, { default: workerUrl }] = await Promise.all([
    import("elkjs/lib/elk-api.js"),
    import("elkjs/lib/elk-worker.min.js?url"),
  ]);
  const worker = new Worker(workerUrl);
  const failed = new Promise<never>((_, reject) => {
    worker.addEventListener("error", () => reject(new EngineError()));
  });
  const elk = new Elk({ workerFactory: () => worker });
  return { layout: (graph) => Promise.race([elk.layout(graph), failed]) };
}

// Over a megabyte: loaded with the first diagram, not with the app, and run in a worker so the UI
// never freezes while it lays out. Tests run in Node, which has no workers: there it runs inline.
let engine: Promise<Engine> | undefined;
const loadEngine = () => {
  engine ??= import.meta.env.VITEST
    ? import("elkjs/lib/elk.bundled.js").then(({ default: Elk }) => new Elk())
    : workerEngine();
  return engine;
};

/** Lays out one zone; if the engine broke, the next diagram (or Retry) loads it again */
async function layoutZone(zone: ElkNode): Promise<ElkNode> {
  try {
    const result = await (await loadEngine()).layout({ id: "root", children: [zone] });
    return result.children?.[0] ?? zone;
  } catch (error) {
    engine = undefined;
    throw error;
  }
}

export function boxWidth(table: GraphTable, measure: Measure): number {
  const header = measure(table.name, true) + 2 * BOX.menuSize;
  const rows = table.columns.map(
    (column) => BOX.iconWidth + measure(column.name, column.isPrimaryKey) + BOX.gap + measure(column.dataType, false),
  );
  const content = Math.ceil(Math.max(header, ...rows)) + 2 * BOX.paddingX + BOX.slack;
  return Math.min(BOX.maxWidth, Math.max(BOX.minWidth, content));
}

export const boxHeight = (table: GraphTable) => BOX.headerHeight + table.columns.length * BOX.rowHeight;

/** Middle of a column's row, from the top of its box */
export const rowCenter = (index: number) => BOX.headerHeight + index * BOX.rowHeight + BOX.rowHeight / 2;

/** Identifies a key's line between layouts (and in a saved diagram) */
export const linkId = (key: GraphForeignKey) =>
  `${key.table}(${key.columns.join(",")})>${key.refTable}(${key.refColumns.join(",")})`;

/** A foreign key between two tables of the graph, by position, with the rows its line joins */
export type Key = { key: GraphForeignKey; from: number; to: number; fromRow: number; toRow: number };

/** Where a key's line leaves its table (right edge) and reaches the referenced one (left edge) */
export function linkEnds({ from, to, fromRow, toRow }: Key, tables: Rect[]): [Point, Point] {
  const [source, target] = [tables[from], tables[to]];
  return [
    { x: source.x + source.width, y: source.y + rowCenter(fromRow) },
    { x: target.x, y: target.y + rowCenter(toRow) },
  ];
}

/** The keys that can be drawn: both tables and first columns exist, each line once */
export function drawableKeys(graph: SchemaGraph): Key[] {
  const index = new Map(graph.tables.map((table, i) => [table.name, i]));
  const row = (table: number, column: string) => graph.tables[table].columns.findIndex((c) => c.name === column);
  const seen = new Set<string>();
  return graph.foreignKeys.flatMap((key) => {
    const from = index.get(key.table);
    const to = index.get(key.refTable);
    // Two keys on the same columns to the same table would draw the same line twice
    const id = JSON.stringify([key.table, key.columns, key.refTable, key.refColumns]);
    if (from === undefined || to === undefined || seen.has(id)) return [];
    seen.add(id);
    const [fromRow, toRow] = [row(from, key.columns[0]), row(to, key.refColumns[0])];
    return fromRow < 0 || toRow < 0 ? [] : [{ key, from, to, fromRow, toRow }];
  });
}

/** A piece of a line: an edge ELK routed inside a zone, or a bundle routed between zones */
type Part = { zone: number; edge: string } | { bundle: number };

/** Lines from a zone to one referenced row of another zone, through the ports on their edges */
type ZoneBundle = { from: number; to: number; key: string; out: string; in: string };

type ZoneNode = ElkNode & { ports: ElkPort[]; edges: ElkExtendedEdge[] };

/**
 * ELK's input, one graph per zone: its tables (a port on each row a line starts or ends at), the lines
 * inside it, and the lines to other zones up to a port on its edge. Also each key's parts.
 */
function zoneGraphs(sizes: { width: number }[], keys: Key[], zones: number[][], zoneOf: number[]) {
  const nodes = sizes.map((size, i): ElkNode & { ports: ElkPort[] } => ({
    id: `t${i}`,
    ...size,
    ports: [],
    layoutOptions: { "elk.portConstraints": "FIXED_POS" },
  }));
  const zoneNodes = zones.map(
    (tables, zone): ZoneNode => ({
      id: `z${zone}`,
      layoutOptions: ZONE_OPTIONS,
      children: tables.map((table) => nodes[table]),
      ports: [],
      edges: [],
    }),
  );
  const ids = new Set<string>();
  const once = (id: string, add: () => void) => {
    if (!ids.has(id)) {
      ids.add(id);
      add();
    }
    return id;
  };
  const side = (out: boolean) => ({ "elk.port.side": out ? "EAST" : "WEST" });
  // Lines leave a key's row on the right of its box and reach the referenced row on the left
  const tablePort = (table: number, row: number, out: boolean) => {
    const id = `t${table}:${row}:${out ? "out" : "in"}`;
    const port = { id, x: out ? sizes[table].width : 0, y: rowCenter(row), width: 0, height: 0 };
    return once(id, () => nodes[table].ports.push({ ...port, layoutOptions: side(out) }));
  };
  const zonePort = (zone: number, id: string, out: boolean) =>
    once(id, () => zoneNodes[zone].ports.push({ id, width: 0, height: 0, layoutOptions: side(out) }));
  const edge = (zone: number, id: string, source: string, target: string): Part => {
    once(id, () => zoneNodes[zone].edges.push({ id, sources: [source], targets: [target] }));
    return { zone, edge: id };
  };

  const bundles: ZoneBundle[] = [];
  const bundleOf = new Map<string, number>();
  const parts = keys.map(({ from, to, fromRow, toRow }, i): Part[] => {
    const source = tablePort(from, fromRow, true);
    const target = tablePort(to, toRow, false);
    const [a, b] = [zoneOf[from], zoneOf[to]];
    if (a === b) return [edge(a, `k${i}`, source, target)];
    // The lines of a zone to the same row leave by one port, and every line to a row arrives by one
    const out = zonePort(a, `z${a}>${target}`, true);
    const into = zonePort(b, `z${b}<${target}`, false);
    const bundle = bundleOf.get(out) ?? bundles.push({ from: a, to: b, key: target, out, in: into }) - 1;
    bundleOf.set(out, bundle);
    return [edge(a, `k${i}>`, source, out), { bundle }, edge(b, `${into}:line`, into, target)];
  });
  return { zoneNodes, bundles, parts };
}

/** Without repeated points, nor points in the middle of a straight run (where the parts of a line meet) */
function simplify(points: Point[]): Point[] {
  const unique = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  return unique.filter((p, i) => {
    const [before, after] = [unique[i - 1], unique[i + 1]];
    if (!before || !after) return true;
    return !((before.x === p.x && p.x === after.x) || (before.y === p.y && p.y === after.y));
  });
}

/**
 * Places the tables and routes their foreign keys, step by step:
 * 1. related tables are grouped in zones;
 * 2. ELK lays out each zone, its lines to other zones ending on its edges;
 * 3. the zones go on a grid, with the lines between them along the corridors;
 * 4. each key's line is joined from its pieces.
 */
export async function layoutDiagram(graph: SchemaGraph, measure: Measure): Promise<DiagramLayout> {
  const boxes = tableBoxes(graph, measure);
  const sizes = boxes.map(({ width, height }) => ({ width, height }));
  const keys = drawableKeys(graph);

  const zones = zonesOf(
    graph.tables.length,
    keys.map(({ from, to }) => [from, to]),
  );
  const zoneOf: number[] = [];
  for (const [zone, tables] of zones.entries()) for (const table of tables) zoneOf[table] = zone;

  const { zoneNodes, bundles, parts } = zoneGraphs(sizes, keys, zones, zoneOf);
  const laidOut = await Promise.all(zoneNodes.map(layoutZone));

  const portAt = (zone: number, id: string) => {
    const port = laidOut[zone].ports?.find((p) => p.id === id);
    return { x: port?.x ?? 0, y: port?.y ?? 0 };
  };
  const grid = arrangeZones(
    laidOut.map((zone) => ({ width: zone.width ?? 0, height: zone.height ?? 0 })),
    bundles.map(({ from, to, key, out, in: into }) => ({
      from,
      to,
      key,
      start: portAt(from, out),
      end: portAt(to, into),
    })),
    { aspectRatio: ASPECT_RATIO, lane: SPACING.line, margin: SPACING.corridor },
  );

  // A zone's edges are relative to it: moved to where the zone landed
  const sections = laidOut.map((zone) => new Map(zone.edges?.map((e) => [e.id, e.sections?.[0]])));
  const pointsOf = (part: Part): Point[] => {
    if ("bundle" in part) return grid.routes[part.bundle];
    const section = sections[part.zone].get(part.edge);
    const offset = grid.offsets[part.zone];
    const points = section ? [section.startPoint, ...(section.bendPoints ?? []), section.endPoint] : [];
    return points.map((p) => ({ x: p.x + offset.x, y: p.y + offset.y }));
  };
  const links = keys.flatMap(({ key }, i) => {
    const points = simplify(parts[i].flatMap(pointsOf));
    return points.length < 2 ? [] : [{ id: linkId(key), key, points }];
  });

  const tables = boxes.map((table, i) => {
    const offset = grid.offsets[zoneOf[i]];
    const node = laidOut[zoneOf[i]].children?.find((child) => child.id === `t${i}`);
    return { ...table, zone: zoneOf[i], x: offset.x + (node?.x ?? 0), y: offset.y + (node?.y ?? 0) };
  });
  return { tables, links };
}

/** Every table as a box sized from its text, not placed yet */
export function tableBoxes(graph: SchemaGraph, measure: Measure): PlacedTable[] {
  // Every key marks its columns, drawn or not (a key to another schema is still a key)
  const keyColumns = new Set(graph.foreignKeys.flatMap((key) => key.columns.map((column) => `${key.table}.${column}`)));
  return graph.tables.map((table) => ({
    name: table.name,
    columns: table.columns.map((column) => ({
      ...column,
      isForeignKey: keyColumns.has(`${table.name}.${column.name}`),
    })),
    x: 0,
    y: 0,
    width: boxWidth(table, measure),
    height: boxHeight(table),
    zone: -1,
  }));
}

/** Where on a table a point falls: its ⋯ button, the rest of its header, or its columns */
export type TableHit = { table: PlacedTable; part: "menu" | "header" | "body" };

/** The table at a canvas point (the one painted last, on top, if they overlap) */
export function hitTable(tables: PlacedTable[], { x, y }: Point): TableHit | null {
  for (let i = tables.length - 1; i >= 0; i--) {
    const table = tables[i];
    if (x < table.x || x > table.x + table.width || y < table.y || y > table.y + table.height) continue;
    if (y > table.y + BOX.headerHeight) return { table, part: "body" };
    return { table, part: x <= table.x + BOX.menuSize ? "menu" : "header" };
  }
  return null;
}

/** The area behind each zone's tables (they may have been moved apart) */
export function zoneAreas(tables: PlacedTable[]): Rect[] {
  const zones = new Map<number, PlacedTable[]>();
  for (const table of tables) if (table.zone >= 0) zones.set(table.zone, [...(zones.get(table.zone) ?? []), table]);
  return [...zones.values()].map((members) => grow(boundsOf(members, []), SPACING.zonePadding));
}

/** The rectangle around the tables and lines */
export function boundsOf(tables: Rect[], links: Link[]): Rect {
  const xs = [...tables.flatMap((t) => [t.x, t.x + t.width]), ...links.flatMap((l) => l.points.map((p) => p.x))];
  const ys = [...tables.flatMap((t) => [t.y, t.y + t.height]), ...links.flatMap((l) => l.points.map((p) => p.y))];
  if (!xs.length) return { x: 0, y: 0, width: 0, height: 0 };
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export const grow = (rect: Rect, by: number): Rect => ({
  x: rect.x - by,
  y: rect.y - by,
  width: rect.width + 2 * by,
  height: rect.height + 2 * by,
});

/** How lines are routed after a table moves: the same room around tables as the layout keeps */
export const ROUTE_OPTIONS = { clearance: SPACING.lineToTable, bendCost: SPACING.layer };

/** A line's SVG path: rounded bends, straight where the marks go */
export const linePath = (points: Point[]) => roundedPath(points, LINE.cornerRadius, MARK_LENGTH);

/**
 * SVG path through `points` (horizontal and vertical segments), with its bends rounded by `radius`.
 * The first and last `straightEnds` pixels stay straight, for the marks drawn there.
 */
export function roundedPath(points: Point[], radius: number, straightEnds = 0): string {
  return lineSteps(points, radius, straightEnds)
    .map(({ to, via }, i) =>
      i === 0 ? `M ${to.x} ${to.y}` : via ? `Q ${via.x} ${via.y} ${to.x} ${to.y}` : `L ${to.x} ${to.y}`,
    )
    .join(" ");
}

/**
 * The steps that draw a line through `points`: the first moves to its start, the others go straight
 * to `to`, or round a bend through `via` (a quadratic curve) — shared by the SVG path and the canvas
 */
export function lineSteps(points: Point[], radius: number, straightEnds = 0): { to: Point; via?: Point }[] {
  const [first, ...rest] = points;
  if (!first) return [];
  const steps: { to: Point; via?: Point }[] = [{ to: first }];
  for (const [i, corner] of rest.entries()) {
    const before = points[i];
    const after = rest[i + 1];
    if (!after) {
      steps.push({ to: corner });
      continue;
    }
    // Never more than half of either segment, so two close bends don't overlap
    const first = i === 0;
    const last = i + 2 === rest.length;
    const r = Math.max(
      0,
      Math.min(
        radius,
        first ? distance(before, corner) - straightEnds : distance(before, corner) / 2,
        last ? distance(corner, after) - straightEnds : distance(corner, after) / 2,
      ),
    );
    steps.push({ to: toward(corner, before, r) }, { to: toward(corner, after, r), via: corner });
  }
  return steps;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The point `length` away from `from`, on the way to `to` */
function toward(from: Point, to: Point, length: number): Point {
  const total = distance(from, to) || 1;
  return { x: from.x + ((to.x - from.x) * length) / total, y: from.y + ((to.y - from.y) * length) / total };
}
