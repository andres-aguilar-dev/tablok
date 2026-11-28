import { describe, expect, it } from "vitest";

import type { GraphForeignKey, GraphTable, SchemaGraph } from "../api/api";
import { type DiagramLayout, GRID_SIZE, layoutDiagram, linkId, type Measure, type Point, rowCenter } from "./diagram";
import { colorTable, type DiagramDoc, docOf, isDoc, moveTable, previewLinks, restoreLayout } from "./diagramEdit";
import { diagramSvg, type SvgTheme } from "./diagramSvg";

const measure: Measure = (text) => text.length * 7;

const table = (name: string, columns: string[]): GraphTable => ({
  name,
  columns: columns.map((column, i) => ({ name: column, dataType: "integer", isPrimaryKey: i === 0 })),
});
const fk = (from: string, column: string, to: string): GraphForeignKey => ({
  table: from,
  columns: [column],
  refTable: to,
  refColumns: ["id"],
});

const GRAPH: SchemaGraph = {
  tables: [
    table("users", ["id", "name"]),
    table("posts", ["id", "user_id", "title"]),
    table("comments", ["id", "post_id", "user_id", "body"]),
    table("tags", ["id", "label"]),
  ],
  foreignKeys: [
    fk("posts", "user_id", "users"),
    fk("comments", "post_id", "posts"),
    fk("comments", "user_id", "users"),
  ],
};

/** No table on another, every line straight from its row to the referenced row and around the tables */
function expectClean({ tables, links }: DiagramLayout) {
  for (const [i, a] of tables.entries()) {
    for (const b of tables.slice(i + 1)) {
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      expect(apart, `${a.name} on ${b.name}`).toBe(true);
    }
  }
  const byName = new Map(tables.map((t) => [t.name, t]));
  for (const { key, points } of links) {
    const [from, to] = [byName.get(key.table), byName.get(key.refTable)];
    if (!from || !to) throw new Error(`${key.table} → ${key.refTable}: no table`);
    const row = (t: typeof from, column: string) => t.columns.findIndex((c) => c.name === column);
    expect(points[0]).toEqual({ x: from.x + from.width, y: from.y + rowCenter(row(from, key.columns[0])) });
    expect(points[points.length - 1]).toEqual({ x: to.x, y: to.y + rowCenter(row(to, key.refColumns[0])) });
    for (const [i, a] of points.slice(0, -1).entries()) {
      const b = points[i + 1];
      expect(a.x === b.x || a.y === b.y).toBe(true);
      for (const box of tables) {
        const inside =
          Math.max(a.x, b.x) > box.x &&
          Math.min(a.x, b.x) < box.x + box.width &&
          Math.max(a.y, b.y) > box.y &&
          Math.min(a.y, b.y) < box.y + box.height;
        expect(inside, `${key.table} → ${key.refTable} over ${box.name}`).toBe(false);
      }
    }
  }
}

const position = (layout: DiagramLayout, name: string): Point => {
  const found = layout.tables.find((t) => t.name === name);
  return { x: found?.x ?? 0, y: found?.y ?? 0 };
};

describe("moveTable", () => {
  it("snaps the table to the grid and routes its lines again", async () => {
    const layout = await layoutDiagram(GRAPH, measure);
    const moved = moveTable(GRAPH, layout, "tags", { x: 1003, y: -497 });
    expect(position(moved, "tags")).toEqual({ x: 1000, y: -500 });
    expectClean(moved);
    const users = moveTable(GRAPH, layout, "users", { x: -611, y: 389 });
    expect(Math.abs(position(users, "users").x % GRID_SIZE)).toBe(0);
    expectClean(users);
    // Lines that didn't touch it, nor sit under it, keep their path
    const untouched = layout.links.find((l) => l.key.refTable === "posts");
    expect(users.links.find((l) => l.id === untouched?.id)?.points).toEqual(untouched?.points);
  });

  it("pushes a table dropped on another to the nearest free spot", async () => {
    const layout = await layoutDiagram(GRAPH, measure);
    const moved = moveTable(GRAPH, layout, "tags", position(layout, "users"));
    expect(position(moved, "tags")).not.toEqual(position(layout, "users"));
    expectClean(moved);
  });

  it("returns the same layout when nothing moves, and a table that isn't there changes nothing", async () => {
    const layout = await layoutDiagram(GRAPH, measure);
    const snapped = moveTable(GRAPH, layout, "tags", { x: 2000, y: 2000 });
    expect(moveTable(GRAPH, snapped, "tags", { x: 2000, y: 2000 })).toBe(snapped);
    expect(moveTable(GRAPH, layout, "nope", { x: 0, y: 0 })).toBe(layout);
  });
});

describe("saved diagrams", () => {
  it("come back as they were saved", async () => {
    const layout = colorTable(
      moveTable(GRAPH, await layoutDiagram(GRAPH, measure), "tags", { x: 900, y: 0 }),
      "users",
      "#ef4444",
    );
    const doc = JSON.parse(JSON.stringify(docOf(layout)));
    expect(isDoc(doc)).toBe(true);
    const restored = restoreLayout(GRAPH, measure, doc);
    expect(restored.tables).toEqual(layout.tables);
    expect(restored.links).toEqual(layout.links);
  });

  it("follow the schema: new tables to the right, new or broken lines routed again", async () => {
    const doc: DiagramDoc = docOf(await layoutDiagram(GRAPH, measure));
    // A saved line that now crosses a table is routed again
    doc.links[linkId(GRAPH.foreignKeys[0])] = [
      { x: -500, y: 0 },
      { x: 500, y: 0 },
    ];
    const grown: SchemaGraph = {
      tables: [...GRAPH.tables, table("likes", ["id", "post_id"])],
      foreignKeys: [...GRAPH.foreignKeys, fk("likes", "post_id", "posts")],
    };
    const restored = restoreLayout(grown, measure, doc);
    const likes = restored.tables.find((t) => t.name === "likes");
    const right = Math.max(...restored.tables.filter((t) => t.name !== "likes").map((t) => t.x + t.width));
    expect(likes?.x).toBeGreaterThan(right);
    expect(likes?.zone).toBe(-1);
    expect(restored.links).toHaveLength(4);
    expectClean(restored);
  });

  it("push off a saved table that grew onto the next one", async () => {
    const layout = await layoutDiagram(GRAPH, measure);
    // Stacked tight, then `users` gains ten columns
    const doc = docOf({
      ...layout,
      tables: layout.tables.map((t, i) => ({ ...t, x: 0, y: i * (t.height + 40) })),
    });
    const grown: SchemaGraph = {
      ...GRAPH,
      tables: GRAPH.tables.map((t) =>
        t.name === "users" ? table("users", ["id", "name", ...Array.from({ length: 10 }, (_, i) => `c${i}`)]) : t,
      ),
    };
    expectClean(restoreLayout(grown, measure, doc));
  });

  it("leave a new table's lines clear of the saved ones", async () => {
    // The new table lands just right of the widest saved one, whose line goes left around it
    const graph: SchemaGraph = {
      tables: [table("a", ["id", "c_id"]), table("c", ["id"]), table("constructor", ["id", "a_id"])],
      foreignKeys: [fk("a", "c_id", "c"), fk("constructor", "a_id", "a")],
    };
    const doc: DiagramDoc = {
      version: 1,
      tables: { a: { x: 0, y: 0, zone: 0 }, c: { x: -600, y: 0, zone: 0 } },
      links: {},
    };
    const restored = restoreLayout(graph, measure, doc);
    expect(restored.tables.find((t) => t.name === "constructor")?.x).toBeGreaterThan(0);
    expectClean(restored);
  });

  it("aren't anything else", () => {
    expect(isDoc(null)).toBe(false);
    expect(isDoc({ version: 2, tables: {}, links: {} })).toBe(false);
    expect(isDoc({ version: 1, tables: {}, links: {} })).toBe(true);
  });
});

describe("previewLinks", () => {
  it("draws only the dragged table's lines, from where it is now", async () => {
    const layout = await layoutDiagram(GRAPH, measure);
    const preview = previewLinks(GRAPH, layout, "posts", { x: 500, y: 500 });
    expect(preview.map((l) => l.id).sort()).toEqual(
      [linkId(GRAPH.foreignKeys[0]), linkId(GRAPH.foreignKeys[1])].sort(),
    );
    expect(preview[0].points[0].y).toBe(500 + rowCenter(1));
  });
});

describe("diagramSvg", () => {
  const theme: SvgTheme = {
    background: "#fff",
    zone: "#eee",
    box: "#fff",
    border: "#ccc",
    separator: "#ddd",
    text: "#111",
    faint: "#888",
    key: "#d48806",
    line: "#555",
    accent: "#ffdc00",
    accentText: "#000",
    font: '"SF Pro" & co',
  };

  it("draws every table, column and line, with its colors, escaped", async () => {
    const layout = colorTable(
      await layoutDiagram({ ...GRAPH, tables: [...GRAPH.tables, table("a<b", ["id"])] }, measure),
      "users",
      "#1e3a8a",
    );
    const svg = diagramSvg(layout, theme);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("a&lt;b");
    expect(svg).toContain('font-family="&quot;SF Pro&quot; &amp; co"');
    expect(svg.match(/marker-start=/g)).toHaveLength(GRAPH.foreignKeys.length);
    expect(svg).toContain('fill="#1e3a8a"');
    // White text on the dark blue header, the accent's text color on the others
    expect(svg).toContain('fill="#ffffff" font-weight="600" text-anchor="middle">users');
    expect(svg).toContain('fill="#000" font-weight="600" text-anchor="middle">posts');
  });
});
