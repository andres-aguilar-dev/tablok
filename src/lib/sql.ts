import type { Engine, TableDetails } from "./api";
import { type SelectStyle, useSettings } from "./settings";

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
  const plain = engine === "postgres" ? /^[a-z_][a-z0-9_]*$/.test(name) : /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
  if (plain && !RESERVED.has(name.toLowerCase())) return name;
  return engine === "postgres" ? `"${name.replace(/"/g, '""')}"` : `[${name.replace(/]/g, "]]")}]`;
}

/**
 * Default query for a table: ordered by the PK and using the row limit from the settings
 * (LIMIT in Postgres, TOP in SQL Server). With `columns` it lists the columns instead of `*`.
 */
export function tableQuery(
  engine: Engine,
  schema: string,
  table: string,
  details?: TableDetails,
  style: SelectStyle = useSettings.getState().selectStyle,
  limit: number = useSettings.getState().defaultLimit,
): string {
  const target = `${quoteIdent(schema, engine)}.${quoteIdent(table, engine)}`;
  const keys = details?.columns.filter((column) => column.isPrimaryKey).map((c) => quoteIdent(c.name, engine)) ?? [];
  const order = keys.length ? `\nORDER BY ${keys.join(", ")}` : "";
  const columns =
    style === "columns" && details?.columns.length
      ? details.columns.map((c) => `  ${quoteIdent(c.name, engine)}`)
      : null;
  const top = limit > 0 && engine === "sqlserver" ? ` TOP ${limit}` : "";
  const select = columns ? `SELECT${top}\n${columns.join(",\n")}` : `SELECT${top} *`;
  const tail = limit > 0 && engine === "postgres" ? `\nLIMIT ${limit}` : "";
  return `${select}\nFROM ${target}${order}${tail}`;
}
