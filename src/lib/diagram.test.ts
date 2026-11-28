import { describe, expect, it } from "vitest";

import type { GraphForeignKey, GraphTable, SchemaGraph } from "../api/api";
import {
  BOX,
  boundsOf,
  boxWidth,
  type DiagramLayout,
  layoutDiagram,
  MARK_LENGTH,
  type Measure,
  type PlacedTable,
  roundedPath,
  rowCenter,
  zoneAreas,
} from "./diagram";

/** About the width of the UI font at 12px */
const CHAR_WIDTH = 7;
const measure: Measure = (text, bold) => text.length * (bold ? CHAR_WIDTH + 1 : CHAR_WIDTH);
/** Rounding slack of ELK's coordinates */
const EPSILON = 0.5;

const table = (name: string, columns: string[], keys = 1): GraphTable => ({
  name,
  columns: columns.map((column, i) => ({ name: column, dataType: "integer", isPrimaryKey: i < keys })),
});
const fk = (from: string, columns: string[], to: string, refColumns: string[]): GraphForeignKey => ({
  table: from,
  columns,
  refTable: to,
  refColumns,
});

/** A composite key, a self-reference, a cycle, two keys between the same tables and lone tables */
const SCHOOL: SchemaGraph = {
  tables: [
    table("students", ["id", "name", "mentor_id", "classroom_id"]),
    table("classrooms", ["id", "building", "number", "head_id"]),
    table("teachers", ["id", "name", "classroom_id"]),
    table("courses", ["id", "code", "title"], 2),
    table("enrollments", ["student_id", "course_id", "course_code", "grade", "reviewer_id"], 0),
    table("settings", ["key", "value"]),
    table("audit_log", ["id", "at", "event"]),
  ],
  foreignKeys: [
    fk("students", ["mentor_id"], "students", ["id"]),
    fk("students", ["classroom_id"], "classrooms", ["id"]),
    fk("classrooms", ["head_id"], "teachers", ["id"]),
    fk("teachers", ["classroom_id"], "classrooms", ["id"]),
    fk("enrollments", ["student_id"], "students", ["id"]),
    fk("enrollments", ["reviewer_id"], "students", ["id"]),
    fk("enrollments", ["course_id", "course_code"], "courses", ["id", "code"]),
    // Dropped: the same line again, and keys with nothing to point at
    fk("enrollments", ["course_id", "course_code"], "courses", ["id", "code"]),
    fk("enrollments", ["grade"], "grades", ["id"]),
    fk("enrollments", ["missing"], "courses", ["id"]),
  ],
};

/** A bigger schema: every table references one or two of the tables before it */
function chain(count: number): SchemaGraph {
  const tables = Array.from({ length: count }, (_, i) =>
    table(`table_${i}`, ["id", "parent_id", "other_id", "label", "created_at"].slice(0, 2 + (i % 4))),
  );
  const foreignKeys = tables.flatMap((t, i) => {
    if (i === 0) return [];
    const keys = [fk(t.name, ["parent_id"], `table_${Math.floor(i / 2)}`, ["id"])];
    if (t.columns.length > 2 && i % 3 === 0) keys.push(fk(t.name, ["other_id"], `table_${i - 1}`, ["id"]));
    return keys;
  });
  return { tables, foreignKeys };
}

/** Whether the axis-aligned segment a–b goes through the inside of `box` (touching its border is fine) */
function crosses(a: { x: number; y: number }, b: { x: number; y: number }, box: PlacedTable): boolean {
  const left = box.x + EPSILON;
  const right = box.x + box.width - EPSILON;
  const top = box.y + EPSILON;
  const bottom = box.y + box.height - EPSILON;
  const [x1, x2] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [y1, y2] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return x1 < right && x2 > left && y1 < bottom && y2 > top;
}

function expectCleanLayout(layout: DiagramLayout) {
  const { tables, links } = layout;
  for (const [i, a] of tables.entries()) {
    for (const b of tables.slice(i + 1)) {
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      expect(apart, `${a.name} overlaps ${b.name}`).toBe(true);
    }
  }
  const byName = new Map(tables.map((t) => [t.name, t]));
  for (const { key, points } of links) {
    const from = byName.get(key.table)!;
    const to = byName.get(key.refTable)!;
    const fromRow = from.columns.findIndex((c) => c.name === key.columns[0]);
    const toRow = to.columns.findIndex((c) => c.name === key.refColumns[0]);
    const label = `${key.table}.${key.columns[0]} → ${key.refTable}`;
    // Leaves the right edge of the key's row and reaches the left edge of the referenced row
    expect(points[0].x, label).toBeCloseTo(from.x + from.width, 0);
    expect(points[0].y, label).toBeCloseTo(from.y + rowCenter(fromRow), 0);
    expect(points[points.length - 1].x, label).toBeCloseTo(to.x, 0);
    expect(points[points.length - 1].y, label).toBeCloseTo(to.y + rowCenter(toRow), 0);
    // The end marks fit on the first and last segments
    const ends = [
      [points[0], points[1]],
      [points[points.length - 2], points[points.length - 1]],
    ];
    for (const [a, b] of ends) expect(Math.hypot(a.x - b.x, a.y - b.y), label).toBeGreaterThanOrEqual(MARK_LENGTH);
    for (const [i, a] of points.slice(0, -1).entries()) {
      const b = points[i + 1];
      const straight = Math.abs(a.x - b.x) < EPSILON || Math.abs(a.y - b.y) < EPSILON;
      expect(straight, `${label}: diagonal segment`).toBe(true);
      for (const box of tables) expect(crosses(a, b, box), `${label} crosses ${box.name}`).toBe(false);
    }
  }
}

describe("layoutDiagram", () => {
  it("places the tables apart and routes every key around them", async () => {
    const layout = await layoutDiagram(SCHOOL, measure);
    expect(layout.tables).toHaveLength(SCHOOL.tables.length);
    expect(layout.links).toHaveLength(7);
    expectCleanLayout(layout);
    const enrollments = layout.tables.find((t) => t.name === "enrollments")!;
    const keyColumns = enrollments.columns.filter((c) => c.isForeignKey).map((c) => c.name);
    expect(keyColumns).toEqual(["student_id", "course_id", "course_code", "grade", "reviewer_id"]);
  });

  it("stays clean on a bigger schema", async () => {
    const layout = await layoutDiagram(chain(80), measure);
    expect(layout.links.length).toBeGreaterThan(80);
    expectCleanLayout(layout);
  });

  it("groups a schema with hubs into zones, about square", async () => {
    // Like `users` and `tenants`: every table references both, and its neighbours in a group of six
    const hubs = [table("users", ["id", "tenant_id"]), table("tenants", ["id"])];
    const groups = Array.from({ length: 60 }, (_, i) =>
      table(`table_${i}`, ["id", "user_id", "tenant_id", "parent_id", "name"]),
    );
    const foreignKeys = [
      fk("users", ["tenant_id"], "tenants", ["id"]),
      ...groups.flatMap((t, i) => [
        fk(t.name, ["user_id"], "users", ["id"]),
        fk(t.name, ["tenant_id"], "tenants", ["id"]),
        ...(i % 6 ? [fk(t.name, ["parent_id"], `table_${i - 1}`, ["id"])] : []),
      ]),
    ];
    const layout = await layoutDiagram({ tables: [...hubs, ...groups], foreignKeys }, measure);
    expect(layout.links).toHaveLength(foreignKeys.length);
    expect(zoneAreas(layout.tables).length).toBeGreaterThan(5);
    const bounds = boundsOf(layout.tables, layout.links);
    const ratio = bounds.width / bounds.height;
    expect(ratio).toBeGreaterThan(0.7);
    expect(ratio).toBeLessThan(2.8);
    expectCleanLayout(layout);
  });

  it("handles a schema without tables", async () => {
    const layout = await layoutDiagram({ tables: [], foreignKeys: [] }, measure);
    expect(layout.tables).toEqual([]);
    expect(layout.links).toEqual([]);
  });
});

describe("boxWidth", () => {
  it("fits the longest row, within bounds", () => {
    const wide = table("t", ["a".repeat(200)]);
    expect(boxWidth(table("t", ["id"]), measure)).toBe(BOX.minWidth);
    expect(boxWidth(wide, measure)).toBe(BOX.maxWidth);
    // Primary key names are semibold
    const row =
      BOX.iconWidth + 20 * CHAR_WIDTH + BOX.gap + "integer".length * CHAR_WIDTH + 2 * BOX.paddingX + BOX.slack;
    expect(boxWidth(table("t", ["b".repeat(20)], 0), measure)).toBe(row);
    expect(boxWidth(table("t", ["b".repeat(20)]), measure)).toBe(row + 20);
  });
});

describe("roundedPath", () => {
  it("rounds each bend, at most half of the shorter segment", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 4 },
      { x: 40, y: 4 },
    ];
    expect(roundedPath(points, 6)).toBe("M 0 0 L 18 0 Q 20 0 20 2 L 20 2 Q 20 4 22 4 L 40 4");
    expect(roundedPath(points.slice(0, 2), 6)).toBe("M 0 0 L 20 0");
    expect(roundedPath([], 6)).toBe("");
    // The end segments keep room for the marks
    const short = [
      { x: 0, y: 0 },
      { x: 12, y: 0 },
      { x: 12, y: 30 },
      { x: 24, y: 30 },
    ];
    expect(roundedPath(short, 8, 10)).toBe("M 0 0 L 10 0 Q 12 0 12 2 L 12 28 Q 12 30 14 30 L 24 30");
  });
});
