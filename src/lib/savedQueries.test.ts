import { describe, expect, it } from "vitest";

import { isLinkedDirty, sqlPreview, suggestQueryName } from "./savedQueries";

describe("isLinkedDirty", () => {
  it("is only dirty for a linked tab whose SQL changed", () => {
    expect(isLinkedDirty({ title: "Users", sql: "select 1" })).toBe(false);
    expect(isLinkedDirty({ title: "Users", sql: "select 1", savedQueryId: "q", savedSql: "select 1" })).toBe(false);
    expect(isLinkedDirty({ title: "Users", sql: "select 2", savedQueryId: "q", savedSql: "select 1" })).toBe(true);
  });

  it("counts whitespace changes", () => {
    expect(isLinkedDirty({ title: "Users", sql: "select 1\n", savedQueryId: "q", savedSql: "select 1" })).toBe(true);
  });
});

describe("suggestQueryName", () => {
  it("uses a leading comment", () => {
    expect(suggestQueryName({ title: "Query 1", sql: "-- Active users by role\nselect 1" })).toBe(
      "Active users by role",
    );
  });

  it("uses a meaningful tab title: a table, a saved query or a renamed tab", () => {
    expect(suggestQueryName({ title: "users", sql: "SELECT * FROM users", table: { name: "users" } })).toBe("users");
    expect(suggestQueryName({ title: "Grades", sql: "select 1", savedQueryId: "q", savedSql: "select 1" })).toBe(
      "Grades",
    );
  });

  it("uses the first line of the SQL for an automatic title", () => {
    expect(suggestQueryName({ title: "Query 3", sql: "\n  SELECT id,   name\nFROM users;" })).toBe("SELECT id, name");
    expect(suggestQueryName({ title: "Query 3", sql: "select count(*) from users;" })).toBe(
      "select count(*) from users",
    );
  });

  it("shortens long lines and falls back to the title", () => {
    const name = suggestQueryName({ title: "Query 1", sql: `SELECT ${"column_name, ".repeat(10)}id FROM t` });
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name.endsWith("…")).toBe(true);
    expect(suggestQueryName({ title: "Query 2", sql: "   " })).toBe("Query 2");
  });
});

describe("sqlPreview", () => {
  it("keeps the first non-empty lines", () => {
    expect(sqlPreview("\nSELECT *\n\nFROM users\n")).toBe("SELECT *\nFROM users");
    expect(sqlPreview("a\nb\nc\nd", 2)).toBe("a\nb\n…");
  });

  it("shortens long lines", () => {
    const line = sqlPreview("x".repeat(100));
    expect(line.length).toBe(80);
    expect(line.endsWith("…")).toBe(true);
  });
});
