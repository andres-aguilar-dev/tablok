import type { Engine, TableDetails } from "../api/api";

/** Default query style for a table: `SELECT *` or the column list */
export type SelectStyle = "star" | "columns";

// Common reserved words: identifiers matching them are always quoted
const RESERVED = new Set([
  "all",
  "and",
  "any",
  "as",
  "asc",
  "between",
  "by",
  "case",
  "check",
  "column",
  "constraint",
  "create",
  "cross",
  "current",
  "default",
  "delete",
  "desc",
  "distinct",
  "drop",
  "else",
  "end",
  "exists",
  "foreign",
  "from",
  "full",
  "grant",
  "group",
  "having",
  "in",
  "index",
  "inner",
  "insert",
  "into",
  "is",
  "join",
  "key",
  "left",
  "like",
  "limit",
  "not",
  "null",
  "offset",
  "on",
  "or",
  "order",
  "outer",
  "primary",
  "references",
  "right",
  "select",
  "session",
  "set",
  "table",
  "then",
  "to",
  "top",
  "union",
  "unique",
  "update",
  "user",
  "using",
  "values",
  "view",
  "when",
  "where",
  "with",
]);

/** Quotes the identifier only when needed */
export function quoteIdent(name: string, engine: Engine): string {
  // Unquoted names fold to lowercase in Postgres; SQL Server and SQLite compare them case-insensitively
  const plain = engine === "postgres" ? /^[a-z_][a-z0-9_]*$/.test(name) : /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
  if (plain && !RESERVED.has(name.toLowerCase())) return name;
  return engine === "sqlserver" ? `[${name.replace(/]/g, "]]")}]` : `"${name.replace(/"/g, '""')}"`;
}

/**
 * Default query for a table: ordered by the PK and capped at `limit` rows
 * (LIMIT in Postgres and SQLite, TOP in SQL Server). With `columns` it lists the columns instead of `*`;
 * `where` (a condition from the filter bar) filters the rows.
 * SQLite tables of the `main` database (the file itself) aren't qualified.
 */
export function tableQuery(
  engine: Engine,
  schema: string,
  table: string,
  details: TableDetails | undefined,
  style: SelectStyle,
  limit: number,
  where: string | null = null,
): string {
  const qualified = !(engine === "sqlite" && schema === "main");
  const target = qualified ? `${quoteIdent(schema, engine)}.${quoteIdent(table, engine)}` : quoteIdent(table, engine);
  const keys = details?.columns.filter((column) => column.isPrimaryKey).map((c) => quoteIdent(c.name, engine)) ?? [];
  const order = keys.length ? `\nORDER BY ${keys.join(", ")}` : "";
  const columns =
    style === "columns" && details?.columns.length
      ? details.columns.map((c) => `  ${quoteIdent(c.name, engine)}`)
      : null;
  const top = limit > 0 && engine === "sqlserver" ? ` TOP ${limit}` : "";
  const select = columns ? `SELECT${top}\n${columns.join(",\n")}` : `SELECT${top} *`;
  const tail = limit > 0 && engine !== "sqlserver" ? `\nLIMIT ${limit}` : "";
  const filter = where ? `\nWHERE ${where}` : "";
  return `${select}\nFROM ${target}${filter}${order}${tail}`;
}
