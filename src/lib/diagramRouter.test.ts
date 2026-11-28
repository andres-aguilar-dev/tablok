import { describe, expect, it } from "vitest";

import type { Point } from "./diagramGrid";
import { elbow, type Rect, routeLine } from "./diagramRouter";

const OPTIONS = { clearance: 18, bendCost: 40 };

/** Whether the line keeps out of every box (running along an edge is fine) */
function clear(points: Point[], boxes: Rect[]) {
  return points.slice(1).every((b, i) => {
    const a = points[i];
    return boxes.every(
      (box) =>
        Math.max(a.x, b.x) <= box.x ||
        Math.min(a.x, b.x) >= box.x + box.width ||
        Math.max(a.y, b.y) <= box.y ||
        Math.min(a.y, b.y) >= box.y + box.height,
    );
  });
}

const straight = (points: Point[]) => points.slice(1).every((b, i) => points[i].x === b.x || points[i].y === b.y);

describe("routeLine", () => {
  const source: Rect = { x: 0, y: 0, width: 100, height: 100 };
  const target: Rect = { x: 400, y: 200, width: 100, height: 100 };
  const start = { x: 100, y: 50 };
  const end = { x: 400, y: 250 };

  it("goes from row to row with straight segments, leaving and arriving horizontally", () => {
    const points = routeLine(start, end, [source, target], OPTIONS);
    expect(points[0]).toEqual(start);
    expect(points[points.length - 1]).toEqual(end);
    expect(points[1].y).toBe(start.y);
    expect(points[points.length - 2].y).toBe(end.y);
    expect(straight(points)).toBe(true);
    expect(points).toHaveLength(4);
  });

  it("goes around a table in the way", () => {
    const wall: Rect = { x: 200, y: -200, width: 60, height: 600 };
    const points = routeLine(start, end, [source, target, wall], OPTIONS);
    expect(straight(points)).toBe(true);
    expect(clear(points, [wall])).toBe(true);
  });

  it("reaches a table behind, and loops back into its own table", () => {
    const behind = routeLine({ x: 500, y: 250 }, { x: 0, y: 50 }, [source, target], OPTIONS);
    expect(straight(behind)).toBe(true);
    expect(clear(behind.slice(1, -1), [source, target])).toBe(true);
    const loop = routeLine({ x: 100, y: 80 }, { x: 0, y: 20 }, [source], OPTIONS);
    expect(straight(loop)).toBe(true);
    expect(clear(loop.slice(1, -1), [source])).toBe(true);
  });

  it("passes between two tables whose free spaces just touch", () => {
    // 36 px apart: each keeps 18 px clear, so the line runs exactly between them
    const left: Rect = { x: 0, y: 0, width: 100, height: 300 };
    const right: Rect = { x: 136, y: -100, width: 100, height: 500 };
    const points = routeLine({ x: 100, y: 50 }, { x: 0, y: 250 }, [left, right], OPTIONS);
    expect(straight(points)).toBe(true);
    expect(clear(points.slice(1, -1), [left, right])).toBe(true);
    expect(points).not.toEqual(elbow({ x: 100, y: 50 }, { x: 0, y: 250 }, OPTIONS.clearance));
  });

  it("falls back to an elbow when boxed in", () => {
    const lid: Rect = { x: 105, y: 40, width: 10, height: 20 };
    expect(routeLine(start, end, [source, target, lid], OPTIONS)).toEqual(elbow(start, end, OPTIONS.clearance));
  });
});
