import type { Engine, TableDetails } from "../api/api";

/** Default query style for a table: `SELECT *` or the column list */
export type SelectStyle = "star" | "columns";

// Reserved words of Postgres, SQL Server and SQLite (and names like current_user that read as
// functions): identifiers matching them are always quoted
const RESERVED = new Set([
  "abort",
  "action",
  "add",
  "after",
  "all",
  "alter",
  "analyse",
  "analyze",
  "and",
  "any",
  "array",
  "as",
  "asc",
  "asymmetric",
  "attach",
  "authorization",
  "autoincrement",
  "before",
  "begin",
  "between",
  "binary",
  "both",
  "by",
  "cascade",
  "case",
  "cast",
  "check",
  "collate",
  "collation",
  "column",
  "commit",
  "concurrently",
  "conflict",
  "constraint",
  "create",
  "cross",
  "current",
  "current_catalog",
  "current_date",
  "current_role",
  "current_schema",
  "current_time",
  "current_timestamp",
  "current_user",
  "database",
  "default",
  "deferrable",
  "deferred",
  "delete",
  "desc",
  "detach",
  "distinct",
  "do",
  "drop",
  "each",
  "else",
  "end",
  "escape",
  "except",
  "exclude",
  "exclusive",
  "exists",
  "explain",
  "fail",
  "false",
  "fetch",
  "filter",
  "following",
  "for",
  "foreign",
  "freeze",
  "from",
  "full",
  "glob",
  "grant",
  "group",
  "groups",
  "having",
  "if",
  "ignore",
  "ilike",
  "immediate",
  "in",
  "index",
  "indexed",
  "initially",
  "inner",
  "insert",
  "instead",
  "intersect",
  "into",
  "is",
  "isnull",
  "join",
  "key",
  "lateral",
  "leading",
  "left",
  "like",
  "limit",
  "localtime",
  "localtimestamp",
  "match",
  "natural",
  "no",
  "not",
  "nothing",
  "notnull",
  "null",
  "of",
  "offset",
  "on",
  "only",
  "or",
  "order",
  "others",
  "outer",
  "over",
  "overlaps",
  "partition",
  "placing",
  "plan",
  "pragma",
  "preceding",
  "primary",
  "query",
  "raise",
  "range",
  "recursive",
  "references",
  "regexp",
  "reindex",
  "release",
  "rename",
  "replace",
  "restrict",
  "returning",
  "right",
  "rollback",
  "row",
  "rows",
  "savepoint",
  "select",
  "session",
  "session_user",
  "set",
  "similar",
  "some",
  "symmetric",
  "system_user",
  "table",
  "tablesample",
  "then",
  "ties",
  "to",
  "top",
  "trailing",
  "transaction",
  "trigger",
  "true",
  "unbounded",
  "union",
  "unique",
  "update",
  "user",
  "using",
  "vacuum",
  "values",
  "variadic",
  "verbose",
  "view",
  "virtual",
  "when",
  "where",
  "window",
  "with",
  "without",
]);

/** Column a table tab is sorted by (clicking its header in the grid) */
export type TableSort = { column: string; descending: boolean };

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
 * `where` (a condition from the filter bar) filters the rows, and `sort` (a column clicked in the grid)
 * orders by that column first, keeping the PK after it so the order is stable. `hidden` columns
 * (removed from the query in the grid) are left out of the column list.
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
  sort: TableSort | null = null,
  hidden: readonly string[] = [],
): string {
  const qualified = !(engine === "sqlite" && schema === "main");
  const target = qualified ? `${quoteIdent(schema, engine)}.${quoteIdent(table, engine)}` : quoteIdent(table, engine);
  const keys = details?.columns.filter((column) => column.isPrimaryKey).map((c) => quoteIdent(c.name, engine)) ?? [];
  const sorted = sort ? quoteIdent(sort.column, engine) : null;
  const orderBy = [
    ...(sorted ? [`${sorted} ${sort?.descending ? "DESC" : "ASC"}`] : []),
    ...keys.filter((key) => key !== sorted),
  ];
  const order = orderBy.length ? `\nORDER BY ${orderBy.join(", ")}` : "";
  const shown = details?.columns.filter((column) => !hidden.includes(column.name)) ?? [];
  // A removed column needs the list (and the list needs at least one column)
  const listed = shown.length > 0 && (style === "columns" || shown.length < (details?.columns.length ?? 0));
  const columns = listed ? shown.map((c) => `  ${quoteIdent(c.name, engine)}`) : null;
  const top = limit > 0 && engine === "sqlserver" ? ` TOP ${limit}` : "";
  const select = columns ? `SELECT${top}\n${columns.join(",\n")}` : `SELECT${top} *`;
  const tail = limit > 0 && engine !== "sqlserver" ? `\nLIMIT ${limit}` : "";
  const filter = where ? `\nWHERE ${where}` : "";
  return `${select}\nFROM ${target}${filter}${order}${tail}`;
}
