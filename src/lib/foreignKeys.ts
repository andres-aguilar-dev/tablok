// Following a foreign key from a cell to the row it points to (pure helpers)
import type { Cell, ColumnCategory, Engine, ForeignKeyDetail } from "../api/api";
import { literal } from "./filters";
import { quoteIdent, tableQuery } from "./sql";

const split = (list: string) =>
  list
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

/** The foreign key a column belongs to (the first one, if several use it) */
export function foreignKeyOf(column: string, foreignKeys: ForeignKeyDetail[]): ForeignKeyDetail | null {
  return foreignKeys.find((fk) => split(fk.columns).includes(column)) ?? null;
}

/**
 * Query for the row a foreign key points to, from the values of the row it's in (every column of a
 * composite key); null when one of them is NULL, which points nowhere. `category` gives each
 * referencing column's kind, used to write its value.
 */
export function referencedRowQuery(
  engine: Engine,
  fk: ForeignKeyDetail,
  valueIn: (column: string) => Cell | undefined,
  category: (column: string) => ColumnCategory | undefined,
  /** Row cap (LIMIT / TOP); 0 for none */
  limit = 1,
): string | null {
  const columns = split(fk.columns);
  const refColumns = split(fk.refColumns);
  if (!columns.length || columns.length !== refColumns.length) return null;
  // One `ref = value` per key column (not through the filter bar's rules, which skip empty values:
  // an empty string is a real key)
  const conditions: string[] = [];
  for (const [index, column] of columns.entries()) {
    const value = valueIn(column);
    if (value === null || value === undefined) return null;
    const kind = category(column) ?? "text";
    const ref = quoteIdent(refColumns[index], engine);
    const target = engine === "postgres" && kind === "json" ? `${ref}::text` : ref;
    conditions.push(`${target} = ${literal(value, kind, engine)}`);
  }
  const where = conditions.join("\n  AND ");
  return tableQuery(engine, fk.refSchema || "main", fk.refTable, undefined, "star", limit, where);
}
