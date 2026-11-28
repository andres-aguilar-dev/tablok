// Schema diagram layout (no DOM): each table becomes a box sized from its text, placed without
// overlaps, and every foreign key a line of horizontal and vertical segments that goes around them
import type { ElkExtendedEdge, ElkNode, ElkPort } from "elkjs/lib/elk-api";

import type { GraphColumn, GraphForeignKey, GraphTable, SchemaGraph } from "../api/api";
import { t } from "../i18n";
import { arrangeZones, type Point } from "./diagramGrid";
import { zonesOf } from "./diagramZones";

export type { Point };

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
};

/** Length of the marks at both ends of a line (crow's foot notation) */
export const MARK_LENGTH = 10;

/** Width of `text` at `BOX.fontSize`, semibold or regular (measured by the caller, which has the font) */
export type Measure = (text: string, bold: boolean) => number;

export type PlacedColumn = GraphColumn & { isForeignKey: boolean };

export type PlacedTable = {
  name: string;
  columns: PlacedColumn[];
  x: number;
  y: number;
  width: number;
  height: number;
};

/** A foreign key's line: from the row of its first column to the row of the column it references */
export type Link = { key: GraphForeignKey; points: Point[] };

/** A group of related tables, drawn as a faint area behind them */
export type Zone = { x: number; y: number; width: number; height: number };

export type DiagramLayout = { tables: PlacedTable[]; links: Link[]; zones: Zone[]; width: number; height: number };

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

/** ELK in a worker. A worker that fails to load would leave its layouts waiting forever: they fail too. */
async function workerEngine(): Promise<Engine> {
  const [{ default: Elk }, { default: workerUrl }] = await Promise.all([
    import("elkjs/lib/elk-api.js"),
    import("elkjs/lib/elk-worker.min.js?url"),
  ]);
  const worker = new Worker(workerUrl);
  const failed = new Promise<never>((_, reject) => {
    worker.addEventListener("error", () => reject(new Error(t("diagram.engineFailed"))));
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
  const header = measure(table.name, true);
  const rows = table.columns.map(
    (column) => BOX.iconWidth + measure(column.name, column.isPrimaryKey) + BOX.gap + measure(column.dataType, false),
  );
  const content = Math.ceil(Math.max(header, ...rows)) + 2 * BOX.paddingX + BOX.slack;
  return Math.min(BOX.maxWidth, Math.max(BOX.minWidth, content));
}

export const boxHeight = (table: GraphTable) => BOX.headerHeight + table.columns.length * BOX.rowHeight;

/** Middle of a column's row, from the top of its box */
export const rowCenter = (index: number) => BOX.headerHeight + index * BOX.rowHeight + BOX.rowHeight / 2;

/** A foreign key between two tables of the graph, by position, with the rows its line joins */
type Key = { key: GraphForeignKey; from: number; to: number; fromRow: number; toRow: number };

/** The keys that can be drawn: both tables and first columns exist, each line once */
function drawableKeys(graph: SchemaGraph): Key[] {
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
  const sizes = graph.tables.map((table) => ({ width: boxWidth(table, measure), height: boxHeight(table) }));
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
    return points.length < 2 ? [] : [{ key, points }];
  });

  // Every key marks its columns, drawn or not (a key to another schema is still a key)
  const keyColumns = new Set(graph.foreignKeys.flatMap((key) => key.columns.map((column) => `${key.table}.${column}`)));
  const tables = graph.tables.map((table, i) => {
    const offset = grid.offsets[zoneOf[i]];
    const node = laidOut[zoneOf[i]].children?.find((child) => child.id === `t${i}`);
    const columns = table.columns.map((column) => ({
      ...column,
      isForeignKey: keyColumns.has(`${table.name}.${column.name}`),
    }));
    return { name: table.name, columns, ...sizes[i], x: offset.x + (node?.x ?? 0), y: offset.y + (node?.y ?? 0) };
  });
  const zoneAreas = laidOut.map((zone, i) => ({
    ...grid.offsets[i],
    width: zone.width ?? 0,
    height: zone.height ?? 0,
  }));
  return { tables, links, zones: zoneAreas, width: grid.width, height: grid.height };
}

/**
 * SVG path through `points` (horizontal and vertical segments), with its bends rounded by `radius`.
 * The first and last `straightEnds` pixels stay straight, for the marks drawn there.
 */
export function roundedPath(points: Point[], radius: number, straightEnds = 0): string {
  const [first, ...rest] = points;
  if (!first) return "";
  const commands = [`M ${first.x} ${first.y}`];
  for (const [i, corner] of rest.entries()) {
    const before = points[i];
    const after = rest[i + 1];
    if (!after) {
      commands.push(`L ${corner.x} ${corner.y}`);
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
    const start = toward(corner, before, r);
    const end = toward(corner, after, r);
    commands.push(`L ${start.x} ${start.y}`, `Q ${corner.x} ${corner.y} ${end.x} ${end.y}`);
  }
  return commands.join(" ");
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The point `length` away from `from`, on the way to `to` */
function toward(from: Point, to: Point, length: number): Point {
  const total = distance(from, to) || 1;
  return { x: from.x + ((to.x - from.x) * length) / total, y: from.y + ((to.y - from.y) * length) / total };
}
