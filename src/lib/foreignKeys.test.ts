import { describe, expect, it } from "vitest";

import type { ColumnCategory, ForeignKeyDetail } from "../api/api";
import { foreignKeyOf, referencedRowQuery } from "./foreignKeys";
import { tableQuery } from "./sql";

const fk = (patch: Partial<ForeignKeyDetail> = {}): ForeignKeyDetail => ({
  name: "fk",
  columns: "tenant_id",
  refSchema: "public",
  refTable: "tenants",
  refColumns: "id",
  onUpdate: "NO ACTION",
  onDelete: "NO ACTION",
  ...patch,
});
const categories: Record<string, ColumnCategory> = { tenant_id: "uuid", org: "number", code: "text" };
const category = (column: string) => categories[column];

describe("foreignKeyOf", () => {
  it("finds the key a column is part of", () => {
    const composite = fk({ name: "c", columns: "org, code", refColumns: "id, code" });
    expect(foreignKeyOf("tenant_id", [fk()])?.refTable).toBe("tenants");
    expect(foreignKeyOf("code", [fk(), composite])?.name).toBe("c");
    expect(foreignKeyOf("name", [fk()])).toBeNull();
  });
});

describe("referencedRowQuery", () => {
  const values: Record<string, string | null> = {
    tenant_id: "1228926d-36d3-4c4c-901c-dd66d2fc628c",
    org: "7",
    code: "o'k",
  };
  const valueIn = (column: string) => values[column];

  it("looks up the referenced row by its key", () => {
    expect(referencedRowQuery("postgres", fk(), valueIn, category)).toBe(
      "SELECT *\nFROM public.tenants\nWHERE id = '1228926d-36d3-4c4c-901c-dd66d2fc628c'\nLIMIT 1",
    );
    expect(referencedRowQuery("sqlserver", fk({ refSchema: "dbo" }), valueIn, category)).toBe(
      "SELECT TOP 1 *\nFROM dbo.tenants\nWHERE id = N'1228926d-36d3-4c4c-901c-dd66d2fc628c'",
    );
    expect(referencedRowQuery("sqlite", fk({ refSchema: "main" }), valueIn, category)).toBe(
      "SELECT *\nFROM tenants\nWHERE id = '1228926d-36d3-4c4c-901c-dd66d2fc628c'\nLIMIT 1",
    );
  });

  it("uses every column of a composite key, typed like the referencing column", () => {
    const composite = fk({ columns: "org, code", refColumns: "id, code", refTable: "codes" });
    expect(referencedRowQuery("postgres", composite, valueIn, category)).toBe(
      "SELECT *\nFROM public.codes\nWHERE id = 7\n  AND code = 'o''k'\nLIMIT 1",
    );
  });

  it("a NULL (or a mismatched key) points nowhere", () => {
    expect(referencedRowQuery("postgres", fk(), () => null, category)).toBeNull();
    expect(referencedRowQuery("postgres", fk({ refColumns: "a, b" }), valueIn, category)).toBeNull();
  });
});

describe("tableQuery hidden columns", () => {
  const details = {
    schema: "public",
    name: "users",
    kind: "table" as const,
    columns: ["id", "name", "Secret Note"].map((name) => ({ name, isPrimaryKey: name === "id" }) as never),
    indexes: [],
    foreignKeys: [],
    rowEstimate: null,
    sizeBytes: null,
    comment: null,
  };

  it("lists the remaining columns, keeping filters and sort", () => {
    expect(tableQuery("postgres", "public", "users", details, "star", 100, "id > 1", null, ["Secret Note"])).toBe(
      "SELECT\n  id,\n  name\nFROM public.users\nWHERE id > 1\nORDER BY id\nLIMIT 100",
    );
    expect(
      tableQuery("sqlserver", "dbo", "users", details, "star", 5, null, { column: "name", descending: true }, ["id"]),
    ).toBe("SELECT TOP 5\n  name,\n  [Secret Note]\nFROM dbo.users\nORDER BY name DESC, id");
  });

  it("keeps * without hidden columns, and never lists zero columns", () => {
    expect(tableQuery("postgres", "public", "users", details, "star", 0, null, null, [])).toBe(
      "SELECT *\nFROM public.users\nORDER BY id",
    );
    expect(
      tableQuery("postgres", "public", "users", details, "star", 0, null, null, ["id", "name", "Secret Note"]),
    ).toBe("SELECT *\nFROM public.users\nORDER BY id");
  });
});

describe("referencedRowQuery edge values", () => {
  it("an empty or blank key is still a key", () => {
    const blank = (column: string) => (column === "code" ? " " : "");
    expect(referencedRowQuery("postgres", fk({ columns: "code", refColumns: "code" }), blank, () => "text")).toBe(
      "SELECT *\nFROM public.tenants\nWHERE code = ' '\nLIMIT 1",
    );
    expect(
      referencedRowQuery(
        "postgres",
        fk(),
        () => "",
        () => "text",
      ),
    ).toBe("SELECT *\nFROM public.tenants\nWHERE id = ''\nLIMIT 1");
  });

  it("quotes reserved words and function-like names", () => {
    expect(
      referencedRowQuery(
        "postgres",
        fk({ refTable: "for", refColumns: "current_user" }),
        () => "1",
        () => "number",
      ),
    ).toBe('SELECT *\nFROM public."for"\nWHERE "current_user" = 1\nLIMIT 1');
  });
});

describe("referencedRowQuery for a new query", () => {
  it("drops the row cap", () => {
    expect(
      referencedRowQuery(
        "postgres",
        fk(),
        () => "7",
        () => "number",
        0,
      ),
    ).toBe("SELECT *\nFROM public.tenants\nWHERE id = 7");
    expect(
      referencedRowQuery(
        "sqlserver",
        fk({ refSchema: "dbo" }),
        () => "7",
        () => "number",
        0,
      ),
    ).toBe("SELECT *\nFROM dbo.tenants\nWHERE id = 7");
  });
});
