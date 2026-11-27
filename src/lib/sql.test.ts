import { describe, expect, it } from "vitest";

import type { ColumnDetail, TableDetails } from "../api/api";
import { quoteIdent, tableQuery } from "./sql";

describe("quoteIdent", () => {
  it("leaves plain identifiers alone", () => {
    expect(quoteIdent("users", "postgres")).toBe("users");
    expect(quoteIdent("_tmp_2", "postgres")).toBe("_tmp_2");
    expect(quoteIdent("Users", "sqlserver")).toBe("Users");
  });

  it("quotes mixed case in Postgres only (unquoted names fold to lowercase there)", () => {
    expect(quoteIdent("UserId", "postgres")).toBe('"UserId"');
    expect(quoteIdent("UserId", "sqlserver")).toBe("UserId");
  });

  it("quotes names that aren't plain identifiers", () => {
    expect(quoteIdent("first name", "postgres")).toBe('"first name"');
    expect(quoteIdent("first name", "sqlserver")).toBe("[first name]");
    expect(quoteIdent("2fa", "postgres")).toBe('"2fa"');
    expect(quoteIdent("año", "postgres")).toBe('"año"');
    expect(quoteIdent("", "postgres")).toBe('""');
  });

  it("quotes reserved words in any case", () => {
    expect(quoteIdent("order", "postgres")).toBe('"order"');
    expect(quoteIdent("user", "postgres")).toBe('"user"');
    expect(quoteIdent("Order", "sqlserver")).toBe("[Order]");
    expect(quoteIdent("TOP", "sqlserver")).toBe("[TOP]");
  });

  it("uses double quotes in SQLite, where unquoted names are case-insensitive", () => {
    expect(quoteIdent("Users", "sqlite")).toBe("Users");
    expect(quoteIdent("first name", "sqlite")).toBe('"first name"');
    expect(quoteIdent("order", "sqlite")).toBe('"order"');
    expect(quoteIdent('a"b', "sqlite")).toBe('"a""b"');
    // Brackets are plain characters inside double quotes
    expect(quoteIdent("a]b", "sqlite")).toBe('"a]b"');
  });

  it("escapes the closing quote by doubling it", () => {
    expect(quoteIdent('say "hi"', "postgres")).toBe('"say ""hi"""');
    expect(quoteIdent("a]b", "sqlserver")).toBe("[a]]b]");
    // `[` needs no escaping inside brackets
    expect(quoteIdent("a[b", "sqlserver")).toBe("[a[b]");
  });
});

function details(columns: [name: string, isPrimaryKey?: boolean][]): TableDetails {
  return {
    schema: "public",
    name: "t",
    kind: "table",
    columns: columns.map(
      ([name, isPrimaryKey = false]): ColumnDetail => ({
        name,
        dataType: "text",
        nullable: true,
        default: null,
        isPrimaryKey,
        isIdentity: false,
        isGenerated: false,
        comment: null,
      }),
    ),
    indexes: [],
    foreignKeys: [],
    rowEstimate: null,
    sizeBytes: null,
    comment: null,
  };
}

describe("tableQuery", () => {
  it("uses LIMIT in Postgres and TOP in SQL Server", () => {
    expect(tableQuery("postgres", "public", "users", undefined, "star", 100)).toBe(
      "SELECT *\nFROM public.users\nLIMIT 100",
    );
    expect(tableQuery("sqlserver", "dbo", "users", undefined, "star", 100)).toBe("SELECT TOP 100 *\nFROM dbo.users");
  });

  it("uses LIMIT and double quotes in SQLite, without qualifying the main database", () => {
    expect(tableQuery("sqlite", "main", "tracks", undefined, "star", 100)).toBe("SELECT *\nFROM tracks\nLIMIT 100");
    const pk = details([["TrackId", true], ["Unit Price"]]);
    expect(tableQuery("sqlite", "main", "Invoice Items", pk, "columns", 50)).toBe(
      'SELECT\n  TrackId,\n  "Unit Price"\nFROM "Invoice Items"\nORDER BY TrackId\nLIMIT 50',
    );
    // Another attached database stays qualified
    expect(tableQuery("sqlite", "temp", "scratch", undefined, "star", 0)).toBe("SELECT *\nFROM temp.scratch");
  });

  it("omits the limit when it is 0", () => {
    expect(tableQuery("postgres", "public", "users", undefined, "star", 0)).toBe("SELECT *\nFROM public.users");
    expect(tableQuery("sqlserver", "dbo", "users", undefined, "star", 0)).toBe("SELECT *\nFROM dbo.users");
  });

  it("orders by the primary key columns, in table order", () => {
    const pk = details([["tenant", true], ["name"], ["id", true]]);
    expect(tableQuery("postgres", "public", "t", pk, "star", 50)).toBe(
      "SELECT *\nFROM public.t\nORDER BY tenant, id\nLIMIT 50",
    );
  });

  it("lists the columns with the `columns` style", () => {
    const pk = details([["id", true], ["Full Name"]]);
    expect(tableQuery("sqlserver", "dbo", "people", pk, "columns", 10)).toBe(
      "SELECT TOP 10\n  id,\n  [Full Name]\nFROM dbo.people\nORDER BY id",
    );
  });

  it("falls back to `*` when the columns are unknown", () => {
    expect(tableQuery("postgres", "public", "t", undefined, "columns", 0)).toBe("SELECT *\nFROM public.t");
    expect(tableQuery("postgres", "public", "t", details([]), "columns", 0)).toBe("SELECT *\nFROM public.t");
  });

  it("quotes the schema and table when needed", () => {
    expect(tableQuery("postgres", "My Schema", "order", undefined, "star", 0)).toBe(
      'SELECT *\nFROM "My Schema"."order"',
    );
    expect(tableQuery("sqlserver", "dbo", "Order Details", undefined, "star", 0)).toBe(
      "SELECT *\nFROM dbo.[Order Details]",
    );
  });
});

describe("quoteIdent per engine", () => {
  it("quotes T-SQL reserved words only in SQL Server", () => {
    expect(quoteIdent("Percent", "sqlserver")).toBe("[Percent]");
    expect(quoteIdent("schema", "sqlserver")).toBe("[schema]");
    expect(quoteIdent("dbo", "sqlserver")).toBe("dbo");
    expect(quoteIdent("public", "postgres")).toBe("public");
    expect(quoteIdent("percent", "postgres")).toBe("percent");
    expect(quoteIdent("window", "postgres")).toBe('"window"');
  });
});
