import type { Engine, QueryResult, RowChange, TableDetails } from "./api";
import type { Edits } from "./workspace";

export type EditTarget = { schema: string; table: string };

export type Editability =
  | { editable: false; reason: string }
  | {
      editable: true;
      target: EditTarget;
      /** Columnas de la PK y su índice en el resultado */
      keys: { column: string; index: number }[];
      /** Índices de las columnas del resultado que se pueden editar */
      columns: Set<number>;
    };

/**
 * Tabla a la que pertenecen las columnas del resultado. En una pestaña de tabla es esa tabla;
 * en una consulta libre, la única tabla de origen (si hay más de una no se edita).
 */
export function editTarget(result: QueryResult | undefined, tableTab?: EditTarget): EditTarget | null {
  if (!result || result.kind !== "rows") return null;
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
): Editability {
  if (!result || result.kind !== "rows") return { editable: false, reason: "" };
  if (!target) return { editable: false, reason: "Solo lectura: el resultado no viene de una sola tabla" };
  if (!details) return { editable: false, reason: "" };
  if (details.kind !== "table") return { editable: false, reason: "Solo lectura: es una vista" };

  const fromTarget = (index: number) => {
    const source = result.columns[index].source;
    return source !== null && source.schema === target.schema && source.table === target.table;
  };

  const primaryKey = details.columns.filter((column) => column.isPrimaryKey);
  if (!primaryKey.length) return { editable: false, reason: "Solo lectura: la tabla no tiene clave primaria" };

  const keys: { column: string; index: number }[] = [];
  for (const column of primaryKey) {
    const index = result.columns.findIndex((c, i) => fromTarget(i) && c.source?.column === column.name);
    if (index === -1) return { editable: false, reason: `Solo lectura: falta la columna clave «${column.name}»` };
    keys.push({ column: column.name, index });
  }

  const columns = new Set<number>();
  result.columns.forEach((column, index) => {
    if (!fromTarget(index) || column.category === "binary") return;
    const detail = details.columns.find((c) => c.name === column.source?.column);
    if (!detail || detail.isGenerated) return;
    // En SQL Server una columna IDENTITY no se puede actualizar
    if (engine === "sqlserver" && detail.isIdentity) return;
    columns.add(index);
  });

  return { editable: true, target, keys, columns };
}

/** Convierte las ediciones de la grilla en los UPDATE que manda el backend */
export function buildChanges(result: QueryResult, edits: Edits, keys: { column: string; index: number }[]): RowChange[] {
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
