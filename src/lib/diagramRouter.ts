// Routes one line between two rows of tables that may be anywhere (after the user moved one):
// horizontal and vertical segments only, around every table, with as few bends as it can.
// A* search over the lines that run along the tables' edges (a Hanan grid).

import type { Point } from "./diagramGrid";

export type Rect = { x: number; y: number; width: number; height: number };

export type RouteOptions = {
  /** Free space kept around every table; also the straight stub at both ends of a line */
  clearance: number;
  /** What a bend costs, in pixels of length: higher means fewer bends, longer lines */
  bendCost: number;
};

/** Moving right, down, left, up: the direction a line runs along */
const STEPS = [
  { dx: 1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: -1 },
];
const RIGHT = 0;

/** Sorted coordinates without repeats */
const axisOf = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

/** A binary heap of states, cheapest first */
class Queue {
  private items: { state: number; cost: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(state: number, cost: number) {
    const items = this.items;
    items.push({ state, cost });
    for (let i = items.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (items[parent].cost <= items[i].cost) break;
      [items[parent], items[i]] = [items[i], items[parent]];
      i = parent;
    }
  }
  /** The cheapest state and its cost */
  pop(): { state: number; cost: number } {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length && last) {
      items[0] = last;
      for (let i = 0; ; ) {
        const [left, right] = [2 * i + 1, 2 * i + 2];
        let least = i;
        if (left < items.length && items[left].cost < items[least].cost) least = left;
        if (right < items.length && items[right].cost < items[least].cost) least = right;
        if (least === i) break;
        [items[least], items[i]] = [items[i], items[least]];
        i = least;
      }
    }
    return top;
  }
}

/** Without points in the middle of a straight run */
export function straighten(points: Point[]): Point[] {
  return points.filter((p, i) => {
    const [before, after] = [points[i - 1], points[i + 1]];
    if (!before || !after) return true;
    if (before.x === p.x && before.y === p.y) return false;
    return !((before.x === p.x && p.x === after.x) || (before.y === p.y && p.y === after.y));
  });
}

/** The quick shape drawn while a table is being dragged: out to the right, across, in from the left */
export function elbow(start: Point, end: Point, clearance: number): Point[] {
  const middle = Math.max(start.x + clearance, (start.x + end.x) / 2);
  if (middle < end.x - clearance || start.x + clearance <= end.x - clearance) {
    return straighten([start, { x: middle, y: start.y }, { x: middle, y: end.y }, end]);
  }
  // The target is behind: out, over to the target's left side, in
  const out = start.x + clearance;
  const into = end.x - clearance;
  const across = (start.y + end.y) / 2;
  return straighten([
    start,
    { x: out, y: start.y },
    { x: out, y: across },
    { x: into, y: across },
    { x: into, y: end.y },
    end,
  ]);
}

/** The first index of `values` (sorted) at or after `value` */
function lowerBound(values: number[], value: number): number {
  let [low, high] = [0, values.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * A router for lines among `boxes`, from and to any of `ends` (the rows lines start or end at). The
 * grid and which of its cells lie inside a table's space are worked out once, for all its lines.
 */
export function createRouter(boxes: Rect[], ends: Point[], options: RouteOptions) {
  const { clearance, bendCost } = options;
  const grown = boxes.map((box) => ({
    left: box.x - clearance,
    right: box.x + box.width + clearance,
    top: box.y - clearance,
    bottom: box.y + box.height + clearance,
  }));
  // Lines leave a row to the right and reach one from the left, a stub away from the table
  const stubs = ends.flatMap(({ x, y }) => [
    { x: x + clearance, y },
    { x: x - clearance, y },
  ]);
  // Plus a frame around everything, so a line can always go around the outermost tables
  const frame = (values: number[]) => [Math.min(...values) - clearance, Math.max(...values) + clearance];
  const xValues = [...stubs.map((p) => p.x), ...grown.flatMap((box) => [box.left, box.right])];
  const yValues = [...stubs.map((p) => p.y), ...grown.flatMap((box) => [box.top, box.bottom])];
  const xs = axisOf([...xValues, ...frame(xValues)]);
  const ys = axisOf([...yValues, ...frame(yValues)]);
  const [columns, rows] = [xs.length, ys.length];
  const node = (column: number, row: number) => row * columns + column;

  // The steps along grid lines strictly inside a table's space (its edges stay free: two tables whose
  // spaces touch still let a line through between them). Grid lines run along every edge, so a step
  // is either all inside a table's space or all out.
  const across = new Uint8Array(columns * rows);
  const along = new Uint8Array(columns * rows);
  for (const box of grown) {
    const [left, right] = [lowerBound(xs, box.left), lowerBound(xs, box.right)];
    const [top, bottom] = [lowerBound(ys, box.top), lowerBound(ys, box.bottom)];
    // Horizontal steps (from a column to the next) on the rows inside, vertical ones on the columns inside
    for (let row = top + 1; row < bottom; row++) across.fill(1, node(left, row), node(right, row));
    for (let row = top; row < bottom; row++) along.fill(1, node(left + 1, row), node(right, row));
  }
  const blocked = (column: number, row: number, dx: number, dy: number) =>
    dy === 0 ? across[node(column + Math.min(dx, 0), row)] === 1 : along[node(column, row + Math.min(dy, 0))] === 1;
  const isFree = (point: Point) =>
    grown.every((box) => !(point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom));

  // A state is a grid point and the direction the line reached it in. Reused by every line: `seen`
  // marks which states the current search has touched.
  const states = columns * rows * STEPS.length;
  const cost = new Float64Array(states);
  const previous = new Int32Array(states);
  const seen = new Uint32Array(states);
  let search = 0;

  /**
   * The line from `start` (on the right edge of its table) to `end` (on the left edge of its table),
   * leaving and arriving horizontally. Falls back to `elbow` when there's no way through.
   */
  return (start: Point, end: Point): Point[] => {
    const from = { x: start.x + clearance, y: start.y };
    const to = { x: end.x - clearance, y: end.y };
    const [fromColumn, fromRow] = [lowerBound(xs, from.x), lowerBound(ys, from.y)];
    const [toColumn, toRow] = [lowerBound(xs, to.x), lowerBound(ys, to.y)];
    if (xs[fromColumn] !== from.x || ys[fromRow] !== from.y || xs[toColumn] !== to.x || ys[toRow] !== to.y) {
      throw new Error("The router was made without this line's ends");
    }
    if (!isFree(from) || !isFree(to)) return elbow(start, end, clearance);
    const goal = node(toColumn, toRow);
    search++;
    const costOf = (state: number) => (seen[state] === search ? cost[state] : Number.POSITIVE_INFINITY);
    // The distance left, plus the fewest bends still needed to arrive moving right: a better guess
    // than distance alone, so the search spreads less
    const estimate = (n: number, direction: number) => {
      const [x, y] = [xs[n % columns], ys[Math.floor(n / columns)]];
      const vertical = direction % 2 === 1;
      const bends = y === to.y ? (vertical ? 1 : direction === RIGHT && x <= to.x ? 0 : 2) : vertical ? 1 : 2;
      return Math.abs(x - to.x) + Math.abs(y - to.y) + bends * bendCost;
    };
    const queue = new Queue();
    const first = node(fromColumn, fromRow) * STEPS.length + RIGHT;
    [seen[first], cost[first], previous[first]] = [search, 0, -1];
    queue.push(first, estimate(node(fromColumn, fromRow), RIGHT));

    // The goal is reached moving right (the last stub goes straight in) or down / up (one more bend
    // into the stub, e.g. when a table sits close on its left); never moving left (back over itself)
    let reached = -1;
    let reachedCost = Number.POSITIVE_INFINITY;
    while (queue.size) {
      const { state, cost: guess } = queue.pop();
      // Nothing left can beat the way found: every guess is at most the real cost
      if (guess >= reachedCost) break;
      const [at, direction] = [Math.floor(state / STEPS.length), state % STEPS.length];
      const [column, row] = [at % columns, Math.floor(at / columns)];
      for (const [turn, { dx, dy }] of STEPS.entries()) {
        // Never straight back
        if (turn === (direction + 2) % STEPS.length) continue;
        const [nextColumn, nextRow] = [column + dx, row + dy];
        if (nextColumn < 0 || nextColumn >= columns || nextRow < 0 || nextRow >= rows) continue;
        if (blocked(column, row, dx, dy)) continue;
        const next = node(nextColumn, nextRow);
        const nextState = next * STEPS.length + turn;
        const length = Math.abs(xs[nextColumn] - xs[column]) + Math.abs(ys[nextRow] - ys[row]);
        const nextCost = costOf(state) + length + (turn === direction ? 0 : bendCost);
        if (nextCost >= costOf(nextState)) continue;
        [seen[nextState], cost[nextState], previous[nextState]] = [search, nextCost, state];
        queue.push(nextState, nextCost + estimate(next, turn));
        const finish = nextCost + (turn === RIGHT ? 0 : bendCost);
        if (next === goal && turn !== (RIGHT + 2) % STEPS.length && finish < reachedCost) {
          [reached, reachedCost] = [nextState, finish];
        }
      }
    }
    if (reached < 0) return elbow(start, end, clearance);

    const path: Point[] = [];
    for (let state = reached; state >= 0; state = previous[state]) {
      const at = Math.floor(state / STEPS.length);
      path.unshift({ x: xs[at % columns], y: ys[Math.floor(at / columns)] });
    }
    return straighten([start, ...path, end]);
  };
}

/** One line among `boxes` (see `createRouter`, better for several lines at once) */
export const routeLine = (start: Point, end: Point, boxes: Rect[], options: RouteOptions) =>
  createRouter(boxes, [start, end], options)(start, end);
