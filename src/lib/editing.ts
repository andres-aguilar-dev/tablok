import type { Cell, Engine, QueryResult, RowChange, TableDetails } from "../api/api";

/** Pending edits: row → column → new value (`null` is NULL) */
export type Edits = Record<number, Record<number, Cell>>;

export type EditTarget = { schema: string; table: string };

export type Editability =
  | { editable: false; reason: string }
  | {
      editable: true;
      target: EditTarget;
      /** PK columns and their index in the result */
      keys: { column: string; index: number }[];
      /** Indexes of the result columns that can be edited */
      columns: Set<number>;
    };

/**
 * Table the result columns belong to. In a table tab it's that table;
 * in a free-form query, the single source table (with more than one, editing is disabled).
 */
export function editTarget(result: QueryResult | undefined, tableTab?: EditTarget): EditTarget | null {
  if (result?.kind !== "rows") return null;
  if (tableTab) return tableTab;
  const sources = new Map<string, EditTarget>();
  for (const column of result.columns) {
    if (column.source) sources.set(`${column.source.schema}.${column.source.table}`, column.source);
  }
  if (sources.size !== 1) return null;
  const [source] = sources.values();
  return { schema: source.schema, table: source.table };
}

export function editability(
  result: QueryResult | undefined,
  engine: Engine,
  target: EditTarget | null,
  details: TableDetails | undefined,
  readOnly = false,
): Editability {
  if (result?.kind !== "rows") return { editable: false, reason: "" };
  if (readOnly) return { editable: false, reason: "Read-only: the connection opens the file read-only" };
  if (!target) return { editable: false, reason: "Read-only: the result doesn't come from a single table" };
  if (!details) return { editable: false, reason: "" };
  if (details.kind !== "table") return { editable: false, reason: "Read-only: this is a view" };

  const fromTarget = (index: number) => {
    const source = result.columns[index].source;
    return source !== null && source.schema === target.schema && source.table === target.table;
  };

  const primaryKey = details.columns.filter((column) => column.isPrimaryKey);
  if (!primaryKey.length) return { editable: false, reason: "Read-only: the table has no primary key" };

  const keys: { column: string; index: number }[] = [];
  for (const column of primaryKey) {
    const index = result.columns.findIndex((c, i) => fromTarget(i) && c.source?.column === column.name);
    if (index === -1) return { editable: false, reason: `Read-only: missing key column "${column.name}"` };
    keys.push({ column: column.name, index });
  }

  const columns = new Set<number>();
  result.columns.forEach((column, index) => {
    if (!fromTarget(index) || column.category === "binary") return;
    const detail = details.columns.find((c) => c.name === column.source?.column);
    if (!detail || detail.isGenerated) return;
    // In SQL Server an IDENTITY column can't be updated
    if (engine === "sqlserver" && detail.isIdentity) return;
    columns.add(index);
  });

  return { editable: true, target, keys, columns };
}

/** Turns the grid edits into the UPDATEs the backend runs */
export function buildChanges(
  result: QueryResult,
  edits: Edits,
  keys: { column: string; index: number }[],
): RowChange[] {
  return Object.entries(edits).map(([row, cells]) => {
    const original = result.rows[Number(row)];
    return {
      key: keys.map(({ column, index }) => ({ column, value: original[index] })),
      values: Object.entries(cells).map(([col, value]) => ({
        column: result.columns[Number(col)].source!.column,
        value,
      })),
    };
  });
}
