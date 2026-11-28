import { describe, expect, it } from "vitest";

import { type Pair, zonesOf } from "./diagramZones";

/** Three cliques of five tables, each table also keyed to the hub 0 (like `users`) */
function cliquesWithHub(): { count: number; pairs: Pair[] } {
  const pairs: Pair[] = [];
  for (let clique = 0; clique < 3; clique++) {
    const tables = Array.from({ length: 5 }, (_, i) => 1 + clique * 5 + i);
    for (const from of tables) {
      pairs.push([from, 0]);
      for (const to of tables) if (to < from) pairs.push([from, to]);
    }
  }
  return { count: 16, pairs };
}

describe("zonesOf", () => {
  it("puts each table in exactly one zone", () => {
    const { count, pairs } = cliquesWithHub();
    const zones = zonesOf(count, pairs);
    expect(zones.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, i) => i));
  });

  it("groups linked tables and keeps the hub apart", () => {
    const { count, pairs } = cliquesWithHub();
    const zones = zonesOf(count, pairs).map((zone) => [...zone].sort((a, b) => a - b));
    expect(zones).toContainEqual([0]);
    expect(zones).toContainEqual([1, 2, 3, 4, 5]);
    expect(zones).toContainEqual([6, 7, 8, 9, 10]);
    expect(zones).toContainEqual([11, 12, 13, 14, 15]);
  });

  it("splits big groups and gathers unlinked tables", () => {
    // A chain of 25 tables, plus 4 tables without keys
    const pairs: Pair[] = Array.from({ length: 24 }, (_, i) => [i + 1, i]);
    const zones = zonesOf(29, pairs);
    expect(Math.max(...zones.map((zone) => zone.length))).toBeLessThanOrEqual(10);
    expect(zones.flat()).toHaveLength(29);
    expect(zones.some((zone) => [25, 26, 27, 28].every((table) => zone.includes(table)))).toBe(true);
  });

  it("handles no tables", () => {
    expect(zonesOf(0, [])).toEqual([]);
  });
});
