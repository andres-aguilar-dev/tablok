import { describe, expect, it } from "vitest";

import { arrangeZones, type Bundle, type Point, type Size } from "./diagramGrid";

const SPACING = { aspectRatio: 1.4, lane: 12, margin: 24 };

/** Pairs of lines to different columns that run along each other (sharing more than a point) */
function overlaps(routes: Point[][], bundles: Bundle[]): string[] {
  const segments = routes.flatMap((route, i) =>
    route.slice(1).map((b, j) => ({ a: route[j], b, key: bundles[i].key, line: i })),
  );
  const found: string[] = [];
  for (const [i, s] of segments.entries()) {
    for (const t of segments.slice(i + 1)) {
      if (s.key === t.key) continue;
      const horizontal = s.a.y === s.b.y && t.a.y === t.b.y && s.a.y === t.a.y;
      const vertical = s.a.x === s.b.x && t.a.x === t.b.x && s.a.x === t.a.x;
      const along = (p: "x" | "y") =>
        Math.min(Math.max(s.a[p], s.b[p]), Math.max(t.a[p], t.b[p])) >
        Math.max(Math.min(s.a[p], s.b[p]), Math.min(t.a[p], t.b[p]));
      if ((horizontal && along("x")) || (vertical && along("y"))) found.push(`${s.line} / ${t.line}`);
    }
  }
  return found;
}

describe("arrangeZones", () => {
  const zones: Size[] = Array.from({ length: 12 }, (_, i) => ({
    width: 300 + (i % 3) * 40,
    height: 200 + (i % 4) * 30,
  }));
  // Each zone has a port per target: they never share a height
  const bundles: Bundle[] = zones.flatMap((_, from) =>
    [0, 5, 11]
      .filter((to) => to !== from)
      .map((to, i) => ({
        from,
        to,
        key: `to${to}`,
        start: { x: zones[from].width, y: 50 + i * 12 },
        end: { x: 0, y: 40 },
      })),
  );
  const grid = arrangeZones(zones, bundles, SPACING);
  const boxes = zones.map((zone, i) => ({ ...grid.offsets[i], ...zone }));

  it("lays the zones on a grid of about the wanted shape, apart", () => {
    const ratio = grid.width / grid.height;
    expect(ratio).toBeGreaterThan(SPACING.aspectRatio / 2);
    expect(ratio).toBeLessThan(SPACING.aspectRatio * 2);
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(apart).toBe(true);
      }
    }
  });

  it("routes from port to port with straight segments that never cross a zone", () => {
    for (const [i, route] of grid.routes.entries()) {
      const { from, to, start, end } = bundles[i];
      expect(route[0]).toEqual({ x: boxes[from].x + start.x, y: boxes[from].y + start.y });
      expect(route[route.length - 1]).toEqual({ x: boxes[to].x + end.x, y: boxes[to].y + end.y });
      for (const [j, a] of route.slice(0, -1).entries()) {
        const b = route[j + 1];
        expect(a.x === b.x || a.y === b.y).toBe(true);
        for (const box of boxes) {
          const inside =
            Math.min(a.x, b.x) < box.x + box.width &&
            Math.max(a.x, b.x) > box.x &&
            Math.min(a.y, b.y) < box.y + box.height &&
            Math.max(a.y, b.y) > box.y;
          expect(inside).toBe(false);
        }
      }
    }
  });

  it("keeps lines to different columns apart", () => {
    expect(overlaps(grid.routes, bundles)).toEqual([]);
    // Two lines between the same zones whose heights swap: going straight, each would run over the other
    const pair: Size[] = [
      { width: 300, height: 300 },
      { width: 300, height: 300 },
    ];
    const crossing: Bundle[] = [
      { from: 0, to: 1, key: "a", start: { x: 300, y: 100 }, end: { x: 0, y: 200 } },
      { from: 0, to: 1, key: "b", start: { x: 300, y: 200 }, end: { x: 0, y: 100 } },
    ];
    expect(overlaps(arrangeZones(pair, crossing, SPACING).routes, crossing)).toEqual([]);
  });

  it("keeps random grids clean", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const step = SPACING.lane;
    for (let round = 0; round < 200; round++) {
      const count = 2 + Math.floor(random() * 10);
      const sizes = Array.from({ length: count }, () => ({
        width: 200 + Math.floor(random() * 10) * step,
        height: 300 + Math.floor(random() * 10) * step,
      }));
      // Like the layout makes them: one bundle per zone and key, each port at its own height (a key
      // is one column of the target, the same end for every bundle to it)
      const ports = new Map<string, number>();
      const used = new Map<number, number>();
      const port = (zone: number, id: string) => {
        if (!ports.has(id)) {
          const index = used.get(zone) ?? 0;
          used.set(zone, index + 1);
          ports.set(id, (1 + 3 * index + Math.floor(random() * 3)) * step);
        }
        return ports.get(id) ?? 0;
      };
      const seen = new Set<string>();
      const bundles: Bundle[] = Array.from({ length: count * 2 }, (_, i) => {
        const from = i % count;
        const to = (from + 1 + Math.floor(random() * (count - 1))) % count;
        const key = `k${Math.floor(random() * 3)}:${to}`;
        return {
          from,
          to,
          key,
          start: { x: sizes[from].width, y: port(from, `out${from}:${key}`) },
          end: { x: 0, y: port(to, key) },
        };
      }).filter(({ from, key }) => !seen.has(`${from}:${key}`) && Boolean(seen.add(`${from}:${key}`)));
      expect(overlaps(arrangeZones(sizes, bundles, SPACING).routes, bundles)).toEqual([]);
    }
  });

  it("handles no zones", () => {
    expect(arrangeZones([], [], SPACING).routes).toEqual([]);
  });
});
