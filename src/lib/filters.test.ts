import { describe, expect, it } from "vitest";

import type { ColumnCategory, Engine } from "../api/api";
import { isActiveFilter, literal, type TableFilter, whereClause } from "./filters";
import { writeRisk } from "./safety";
import { tableQuery } from "./sql";

const CATEGORIES: Record<string, ColumnCategory> = { id: "number", name: "text", active: "bool", created: "datetime" };
const category = (column: string) => CATEGORIES[column];
const filter = (column: string, op: TableFilter["op"], value = ""): TableFilter => ({ id: column, column, op, value });
const where = (filters: TableFilter[], engine: Engine = "postgres") => whereClause(filters, engine, category);

describe("literal", () => {
  it("writes numbers bare only in number columns", () => {
    expect(literal("42", "number", "postgres")).toBe("42");
    expect(literal("-1.5e3", "number", "postgres")).toBe("-1.5e3");
    expect(literal("42", "text", "postgres")).toBe("'42'");
  });

  it("never lets SQL through unquoted", () => {
    expect(literal("1 OR 1=1", "number", "postgres")).toBe("'1 OR 1=1'");
    expect(literal("x'; DROP TABLE t; --", "text", "postgres")).toBe("'x''; DROP TABLE t; --'");
    expect(literal("o'brien", "text", "sqlserver")).toBe("N'o''brien'");
  });

  it("writes booleans for each engine", () => {
    expect(literal("true", "bool", "postgres")).toBe("TRUE");
    expect(literal("no", "bool", "sqlserver")).toBe("0");
    expect(literal("maybe", "bool", "sqlite")).toBe("'maybe'");
  });
});

describe("whereClause", () => {
  it("joins the active filters with AND and skips incomplete ones", () => {
    expect(where([filter("id", "gt", "10"), filter("name", "eq", ""), filter("created", "isNull")])).toBe(
      "id > 10\n  AND created IS NULL",
    );
    expect(where([filter("name", "eq", "  ")])).toBeNull();
    expect(where([])).toBeNull();
    expect(isActiveFilter(filter("name", "notNull"))).toBe(true);
  });

  it("writes LIKE with the special characters taken literally", () => {
    expect(where([filter("name", "contains", "50%_off")])).toBe("name ILIKE '%50!%!_off%' ESCAPE '!'");
    expect(where([filter("id", "startsWith", "12")])).toBe("id::text ILIKE '12%' ESCAPE '!'");
    expect(where([filter("name", "endsWith", "[x]!")], "sqlserver")).toBe("name LIKE N'%![x]!!' ESCAPE '!'");
    expect(where([filter("id", "notContains", "7")], "sqlserver")).toBe(
      "CAST(id AS NVARCHAR(MAX)) NOT LIKE N'%7%' ESCAPE '!'",
    );
    expect(where([filter("name", "contains", "a")], "sqlite")).toBe("name LIKE '%a%' ESCAPE '!'");
  });

  it("writes IN lists and quotes names when needed", () => {
    expect(where([filter("id", "in", "1, 2,,3")])).toBe("id IN (1, 2, 3)");
    expect(where([filter("id", "in", " , ")])).toBeNull();
    expect(whereClause([filter("User Name", "eq", "a")], "sqlserver", () => "text")).toBe("[User Name] = N'a'");
    // Unknown columns are compared as text
    expect(where([filter("other", "eq", "5")])).toBe("other = '5'");
  });

  it("goes between FROM and ORDER BY / LIMIT, and after TOP", () => {
    const details = {
      schema: "public",
      name: "users",
      kind: "table" as const,
      columns: [{ name: "id", isPrimaryKey: true } as never],
      indexes: [],
      foreignKeys: [],
      rowEstimate: null,
      sizeBytes: null,
      comment: null,
    };
    expect(tableQuery("postgres", "public", "users", details, "star", 100, "id > 1")).toBe(
      "SELECT *\nFROM public.users\nWHERE id > 1\nORDER BY id\nLIMIT 100",
    );
    expect(tableQuery("sqlserver", "dbo", "users", details, "star", 50, "id > 1")).toBe(
      "SELECT TOP 50 *\nFROM dbo.users\nWHERE id > 1\nORDER BY id",
    );
  });

  it("filtered queries stay read-only for the Production check", () => {
    const filters = [filter("name", "eq", "x'; DELETE FROM t; SELECT 'into"), filter("name", "contains", "update")];
    for (const engine of ["postgres", "sqlserver", "sqlite"] as const) {
      const sql = tableQuery(engine, "public", "users", undefined, "star", 100, whereClause(filters, engine, category));
      expect(writeRisk(sql), sql).toEqual({ writes: false, destructive: false });
    }
  });
});

describe("categoryOfType", () => {
  it("reads common declared types", async () => {
    const { categoryOfType } = await import("./filters");
    expect(categoryOfType("integer")).toBe("number");
    expect(categoryOfType("numeric(10,2)")).toBe("number");
    expect(categoryOfType("bit")).toBe("bool");
    expect(categoryOfType("boolean")).toBe("bool");
    expect(categoryOfType("character varying")).toBe("text");
    expect(categoryOfType("timestamp with time zone")).toBe("text");
  });
});
