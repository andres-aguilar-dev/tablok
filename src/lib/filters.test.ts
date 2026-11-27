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
    expect(where([filter("name", "contains", "50%_off")])).toBe("name::text ILIKE '%50!%!_off%' ESCAPE '!'");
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
    expect(categoryOfType("timestamp with time zone")).toBe("datetime");
    expect(categoryOfType("uniqueidentifier")).toBe("uuid");
    expect(categoryOfType("jsonb")).toBe("json");
  });
});

describe("temporalKind", () => {
  it("tells dates, timestamps and times apart", async () => {
    const { temporalKind } = await import("./filters");
    expect(temporalKind("date")).toBe("date");
    expect(temporalKind("timestamp with time zone")).toBe("datetime");
    expect(temporalKind("datetime2")).toBe("datetime");
    expect(temporalKind("smalldatetime")).toBe("datetime");
    expect(temporalKind("datetimeoffset")).toBe("datetime");
    expect(temporalKind("time without time zone")).toBe("time");
    expect(temporalKind("timetz")).toBe("time");
    expect(temporalKind("interval")).toBeNull();
    expect(temporalKind("text")).toBeNull();
  });
});

describe("filterProblem", () => {
  it("checks values against the column", async () => {
    const { filterProblem } = await import("./filters");
    const col = (category: ColumnCategory, temporal: "date" | "datetime" | "time" | null = null) => ({
      name: "c",
      category,
      temporal,
    });
    const check = (op: TableFilter["op"], value: string, column: ReturnType<typeof col>) =>
      filterProblem(filter("c", op, value), column);
    expect(check("gt", "12", col("number"))).toBeNull();
    expect(check("gt", "abc", col("number"))).toBe("query.filterExpectNumber");
    expect(check("in", "1, x", col("number"))).toBe("query.filterExpectNumber");
    expect(check("eq", "1228926d-36d3-4c4c-901c-dd66d2fc628c", col("uuid"))).toBeNull();
    expect(check("gt", "1228926d", col("uuid"))).toBe("query.filterExpectUuid");
    expect(check("eq", "maybe", col("bool"))).toBe("query.filterExpectBool");
    expect(check("eq", "2026-11-27", col("datetime", "date"))).toBeNull();
    expect(check("eq", "2026-02-30", col("datetime", "date"))).toBe("query.filterExpectDate");
    expect(check("eq", "27/11/2026", col("datetime", "date"))).toBe("query.filterExpectDate");
    expect(check("gte", "2026-11-27 14:30", col("datetime", "datetime"))).toBeNull();
    expect(check("gte", "2026-11-27T14:30:05.123+02:00", col("datetime", "datetime"))).toBeNull();
    expect(check("gte", "2026-11-27", col("datetime", "datetime"))).toBeNull();
    expect(check("gte", "2026-11-27 25:00", col("datetime", "datetime"))).toBe("query.filterExpectDateTime");
    expect(check("lt", "14:30", col("datetime", "time"))).toBeNull();
    expect(check("lt", "2pm", col("datetime", "time"))).toBe("query.filterExpectTime");
    // Text matches and empty or valueless filters aren't checked
    expect(check("contains", "abc", col("number"))).toBeNull();
    expect(check("eq", "", col("number"))).toBeNull();
    expect(check("isNull", "", col("number"))).toBeNull();
    expect(filterProblem(filter("c", "eq", "x"), undefined)).toBeNull();
  });

  it("compares json as text in Postgres", () => {
    expect(whereClause([filter("data", "eq", '{"a":1}')], "postgres", () => "json")).toBe(`data::text = '{"a":1}'`);
  });
});

describe("tableQuery sort", () => {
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

  it("orders by the sorted column first and keeps the key after it", () => {
    expect(
      tableQuery("postgres", "public", "users", details, "star", 100, null, { column: "name", descending: true }),
    ).toBe("SELECT *\nFROM public.users\nORDER BY name DESC, id\nLIMIT 100");
    expect(
      tableQuery("sqlserver", "dbo", "users", details, "star", 10, "id > 1", { column: "id", descending: false }),
    ).toBe("SELECT TOP 10 *\nFROM dbo.users\nWHERE id > 1\nORDER BY id ASC");
    expect(
      tableQuery("postgres", "public", "users", undefined, "star", 0, null, {
        column: "Created At",
        descending: false,
      }),
    ).toBe('SELECT *\nFROM public.users\nORDER BY "Created At" ASC');
  });
});

describe("fixes from review", () => {
  it("IN on json compares as text; cell values are used exactly", () => {
    expect(whereClause([filter("data", "in", "1, 2")], "postgres", () => "json")).toBe("data::text IN ('1', '2')");
    expect(where([{ ...filter("name", "eq", ""), exact: true }])).toBe("name = ''");
  });

  it("accepts SQL Server datetimeoffset text and keeps interval / point out of numbers", async () => {
    const { categoryOfType, filterProblem } = await import("./filters");
    expect(
      filterProblem(filter("c", "eq", "2026-01-01 10:00:00 +00:00"), {
        name: "c",
        category: "datetime",
        temporal: "datetime",
      }),
    ).toBeNull();
    expect(categoryOfType("interval")).toBe("text");
    expect(categoryOfType("point")).toBe("text");
    expect(categoryOfType("int4")).toBe("number");
    expect(categoryOfType("bigint")).toBe("number");
  });

  it("new filter ids don't repeat", async () => {
    const { newFilter } = await import("./filters");
    expect(newFilter("a").id).not.toBe(newFilter("a").id);
  });
});

describe("SQL Server dates", () => {
  it("writes the forms every DATEFORMAT reads the same", () => {
    expect(literal("2026-03-05", "datetime", "sqlserver")).toBe("N'20260305'");
    expect(literal("2026-03-05 10:20:30", "datetime", "sqlserver")).toBe("N'2026-03-05T10:20:30'");
    expect(literal("2026-03-05 9:20", "datetime", "sqlserver")).toBe("N'2026-03-05T09:20'");
    expect(literal("2026-01-01 10:00:00 +00:00", "datetime", "sqlserver")).toBe("N'2026-01-01T10:00:00+00:00'");
    expect(literal("2026-03-05", "datetime", "postgres")).toBe("'2026-03-05'");
  });
});
