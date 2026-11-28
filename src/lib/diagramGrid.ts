// Places a diagram's zones on a grid of about the wanted shape, and routes the lines between zones
// through the corridors around them: horizontal and vertical segments only, never over a zone

export type Point = { x: number; y: number };

export type Size = { width: number; height: number };

/** Lines from one zone to one column of another zone: they share their way between the two */
export type Bundle = {
  from: number;
  to: number;
  /** Lines with the same key end at the same column, so they may share a lane */
  key: string;
  /** Where it leaves `from` (on its right edge) and reaches `to` (on its left edge), relative to each zone */
  start: Point;
  end: Point;
};

export type Spacing = {
  /** Width / height to aim for */
  aspectRatio: number;
  /** Between parallel lines of a corridor */
  lane: number;
  /** Between a zone and the first lane of a corridor (also an empty corridor's half width) */
  margin: number;
};

export type Grid = { offsets: Point[]; routes: Point[][]; width: number; height: number };

type Cell = { row: number; column: number };

/**
 * The lanes of a corridor, one per key that goes through it. In a vertical corridor, the lines
 * leaving the zone on its left take the first lanes and the ones arriving at the zone on its right
 * the last, so their short horizontal stubs never run over each other. Horizontal corridors only
 * use `first`.
 */
type Corridor = { first: Map<string, number>; last: Map<string, number> };

const corridors = (count: number): Corridor[] =>
  Array.from({ length: count }, () => ({ first: new Map(), last: new Map() }));

const take = (lanes: Map<string, number>, key: string) => {
  if (!lanes.has(key)) lanes.set(key, lanes.size);
};

/** Start of each corridor and of each row (or column) after it, for these lane counts */
function axis(sizes: number[], corridors: Corridor[], spacing: Spacing) {
  const lanes = ({ first, last }: Corridor) => first.size + last.size;
  const width = (corridor: Corridor) => 2 * spacing.margin + Math.max(0, lanes(corridor) - 1) * spacing.lane;
  const corridorStarts: number[] = [];
  const starts: number[] = [];
  let at = 0;
  for (const [i, corridor] of corridors.entries()) {
    corridorStarts.push(at);
    at += width(corridor);
    if (i < sizes.length) {
      starts.push(at);
      at += sizes[i];
    }
  }
  const at0 = (i: number) => corridorStarts[i] + spacing.margin;
  const { lane } = spacing;
  return {
    starts,
    total: at,
    first: (i: number, key: string) => at0(i) + (corridors[i].first.get(key) ?? 0) * lane,
    last: (i: number, key: string) => at0(i) + (corridors[i].first.size + (corridors[i].last.get(key) ?? 0)) * lane,
  };
}

/**
 * Tallest zones first, in rows of `columns`, and the widest first within each row: rows of similar
 * height and columns of similar width waste the least space
 */
function cellsOf(zones: Size[], columns: number): Cell[] {
  const cells: Cell[] = new Array(zones.length);
  const order = zones.map((_, i) => i).sort((a, b) => zones[b].height - zones[a].height);
  for (let start = 0; start < order.length; start += columns) {
    const row = order.slice(start, start + columns).sort((a, b) => zones[b].width - zones[a].width);
    for (const [column, zone] of row.entries()) cells[zone] = { row: start / columns, column };
  }
  return cells;
}

function extents(zones: Size[], cells: Cell[]) {
  const widths: number[] = [];
  const heights: number[] = [];
  for (const [i, { row, column }] of cells.entries()) {
    widths[column] = Math.max(widths[column] ?? 0, zones[i].width);
    heights[row] = Math.max(heights[row] ?? 0, zones[i].height);
  }
  return { widths, heights };
}

/** The number of columns whose grid comes closest to the wanted shape */
function bestColumns(zones: Size[], spacing: Spacing): number {
  let best = { columns: 1, score: Number.POSITIVE_INFINITY };
  for (let columns = 1; columns <= zones.length; columns++) {
    const { widths, heights } = extents(zones, cellsOf(zones, columns));
    const corridor = 2 * spacing.margin;
    const width = widths.reduce((sum, w) => sum + w + corridor, corridor);
    const height = heights.reduce((sum, h) => sum + h + corridor, corridor);
    const score = Math.abs(Math.log(width / height / spacing.aspectRatio));
    if (score < best.score) best = { columns, score };
  }
  return best.columns;
}

export function arrangeZones(zones: Size[], bundles: Bundle[], spacing: Spacing): Grid {
  const columns = bestColumns(zones, spacing);
  const cells = cellsOf(zones, columns);
  const { widths, heights } = extents(zones, cells);
  const vertical = corridors(widths.length + 1);
  const horizontal = corridors(heights.length + 1);

  // Each line leaves by the corridor right of its zone, crosses along the corridor above or below a
  // row, and arrives by the corridor left of its target
  const plans = bundles.map(({ from, to, key, start, end }) => {
    const [source, target] = [cells[from], cells[to]];
    const [exit, entry] = [source.column + 1, target.column];
    const below = (start.y + end.y) / 2 > heights[source.row] / 2;
    const across =
      target.row > source.row ? source.row + 1 : target.row < source.row ? source.row : source.row + (below ? 1 : 0);
    take(vertical[exit].first, key);
    take(horizontal[across].first, key);
    take(vertical[entry].last, key);
    return { exit, entry, across, row: source.row };
  });

  const x = axis(widths, vertical, spacing);
  const y = axis(heights, horizontal, spacing);
  const offsets = cells.map(({ row, column }) => ({ x: x.starts[column], y: y.starts[row] }));
  const absolute = (zone: number, point: Point) => ({ x: offsets[zone].x + point.x, y: offsets[zone].y + point.y });

  // Heights at which other lines arrive at each zone (by "row,column"), from the left
  const arrivals = new Map<string, { y: number; key: string }[]>();
  for (const { to, key, end } of bundles) {
    const cell = `${cells[to].row},${cells[to].column}`;
    arrivals.set(cell, [...(arrivals.get(cell) ?? []), { y: absolute(to, end).y, key }]);
  }

  const routes = bundles.map(({ from, to, key, start, end }, i) => {
    const { exit, entry, across, row } = plans[i];
    const [a, b] = [absolute(from, start), absolute(to, end)];
    const into = x.last(entry, key);
    // Into the next column: straight across its corridor, unless that would run over another arriving line
    const blocked = arrivals.get(`${row},${exit}`)?.some((other) => other.y === a.y && other.key !== key);
    if (exit === entry && !blocked) return [a, { x: into, y: a.y }, { x: into, y: b.y }, b];
    const [out, level] = [x.first(exit, key), y.first(across, key)];
    return [a, { x: out, y: a.y }, { x: out, y: level }, { x: into, y: level }, { x: into, y: b.y }, b];
  });
  return { offsets, routes, width: x.total, height: y.total };
}
