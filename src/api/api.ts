import { invoke } from "@tauri-apps/api/core";

export type Engine = "postgres" | "sqlserver" | "sqlite";
export type SslMode = "disable" | "prefer" | "require" | "verify-ca" | "verify-full";

export type ConnectionConfig = {
  id: string;
  name: string;
  engine: Engine;
  /** Server engines; empty for SQLite */
  host: string;
  port: number;
  username: string;
  database: string;
  /** SQLite: path of the database file */
  path?: string;
  /** SQLite: open the file read-only */
  readOnly?: boolean;
  sslMode: SslMode;
  /** Postgres: PEM file with the CA certificates to trust (verify-ca / verify-full) */
  sslRootCert?: string;
  encrypt: boolean;
  trustCert: boolean;
  savePassword: boolean;
  /** Sidebar folder; missing or null is the root */
  folderId?: string | null;
  /** Missing or null: no tag */
  tagId?: string | null;
  /** Position within its folder (or the root); missing is 0 */
  order?: number;
};

/** Sidebar folder (one level deep) */
/** Sidebar folder; `color` is the `#rrggbb` of its icon */
export type Folder = { id: string; name: string; order: number; collapsed: boolean; color: string };

/** Connection tag; `builtin` marks the seeded Production / Testing / Local tags */
export type Tag = { id: string; name: string; color: string; builtin: boolean };

/** Folders and tag definitions (`library.json`) */
export type Library = { folders: Folder[]; tags: Tag[] };

export type ObjectKind = "table" | "view" | "materialized_view" | "foreign_table";

export type DbObject = { name: string; kind: ObjectKind };

/** Space a table takes on disk; each part null when the server doesn't say */
export type TableStorage = {
  total: number | null;
  data: number | null;
  indexes: number | null;
  /** Values stored out of the row: TOAST (Postgres), LOB / overflow pages (SQL Server) */
  external: number | null;
  rows: number | null;
  indexSizes: { name: string; bytes: number }[];
};

export type ColumnDetail = {
  name: string;
  dataType: string;
  nullable: boolean;
  default: string | null;
  isPrimaryKey: boolean;
  isIdentity: boolean;
  isGenerated: boolean;
  comment: string | null;
};

export type IndexDetail = {
  name: string;
  columns: string;
  isUnique: boolean;
  isPrimary: boolean;
  method: string;
  definition: string | null;
};

export type ForeignKeyDetail = {
  name: string;
  columns: string;
  refSchema: string;
  refTable: string;
  refColumns: string;
  onUpdate: string;
  onDelete: string;
};

export type TableDetails = {
  schema: string;
  name: string;
  kind: ObjectKind;
  columns: ColumnDetail[];
  indexes: IndexDetail[];
  foreignKeys: ForeignKeyDetail[];
  rowEstimate: number | null;
  sizeBytes: number | null;
  comment: string | null;
};

/** A schema's tables and the foreign keys between them (`schema_graph`) */
export type SchemaGraph = { tables: GraphTable[]; foreignKeys: GraphForeignKey[] };

export type GraphTable = { name: string; columns: GraphColumn[] };

export type GraphColumn = { name: string; dataType: string; isPrimaryKey: boolean };

/** A foreign key of `table`: `columns[i]` references `refColumns[i]` */
export type GraphForeignKey = { table: string; columns: string[]; refTable: string; refColumns: string[] };

export type ColumnCategory = "number" | "bool" | "text" | "datetime" | "json" | "uuid" | "binary";

export type ResultColumn = {
  name: string;
  typeName: string;
  category: ColumnCategory;
  source: { schema: string; table: string; column: string } | null;
};

export type Cell = string | null;

export type QueryResult = {
  kind: "rows" | "command";
  columns: ResultColumn[];
  rows: Cell[][];
  hasMore: boolean;
  rowsAffected: number | null;
  elapsedMs: number;
  messages: string[];
};

export type ExportFormat = "xlsx" | "csv" | "json";

/** A query run from a tab (`tablok.db`); `executedAt` is in milliseconds since the epoch */
export type HistoryEntry = {
  id: number;
  connectionId: string;
  database: string;
  sql: string;
  executedAt: number;
  ok: boolean;
};

/** A query saved by name for a connection (`tablok.db`); times in milliseconds since the epoch */
export type SavedQuery = {
  id: string;
  connectionId: string;
  database: string;
  name: string;
  sql: string;
  createdAt: number;
  updatedAt: number;
};

export type CellValue = { column: string; value: Cell };
export type RowChange = { key: CellValue[]; values: CellValue[] };

/** Error sent by the backend when the connection has no saved password */
export const PASSWORD_REQUIRED = "PASSWORD_REQUIRED";

export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

export const api = {
  listConnections: () => invoke<ConnectionConfig[]>("list_connections"),
  saveConnection: (connection: ConnectionConfig, password: string | null) =>
    invoke<ConnectionConfig>("save_connection", { connection, password }),
  deleteConnection: (id: string) => invoke<void>("delete_connection", { id }),
  /** Moves a connection to a folder (null: the root) at `index` among its connections; returns them all */
  moveConnection: (id: string, folderId: string | null, index: number) =>
    invoke<ConnectionConfig[]>("move_connection", { id, folderId, index }),
  getLibrary: () => invoke<Library>("get_library"),
  /** Replaces the folders (new ones with an empty id); deleted folders' connections go back to the root */
  saveFolders: (folders: Folder[]) => invoke<Library>("save_folders", { folders }),
  /** Replaces the tags (new ones with an empty id); deleted tags are cleared from their connections */
  saveTags: (tags: Tag[]) => invoke<Library>("save_tags", { tags }),
  testConnection: (connection: ConnectionConfig, password: string | null) =>
    invoke<string>("test_connection", { connection, password }),
  unlockConnection: (id: string, password: string) => invoke<void>("unlock_connection", { id, password }),
  disconnect: (id: string) => invoke<void>("disconnect", { id }),

  listDatabases: (connectionId: string) => invoke<string[]>("list_databases", { connectionId }),
  listSchemas: (connectionId: string, database: string) => invoke<string[]>("list_schemas", { connectionId, database }),
  listObjects: (connectionId: string, database: string, schema: string) =>
    invoke<DbObject[]>("list_objects", { connectionId, database, schema }),
  tableDetails: (connectionId: string, database: string, schema: string, table: string) =>
    invoke<TableDetails>("table_details", { connectionId, database, schema, table }),
  /** Tables, columns and the foreign keys between them, for the schema diagram */
  schemaGraph: (connectionId: string, database: string, schema: string) =>
    invoke<SchemaGraph>("schema_graph", { connectionId, database, schema }),
  /** The schema's saved diagram (layout JSON, see `DiagramDoc`), or null if it was never rearranged */
  getDiagram: (connectionId: string, database: string, schema: string) =>
    invoke<string | null>("get_diagram", { connectionId, database, schema }),
  /** Saves the schema's diagram: one per schema, replaced on every save */
  saveDiagram: (connectionId: string, database: string, schema: string, layout: string) =>
    invoke<void>("save_diagram", { connectionId, database, schema, layout }),
  deleteDiagram: (connectionId: string, database: string, schema: string) =>
    invoke<void>("delete_diagram", { connectionId, database, schema }),
  /** Size of each table of the schema (bytes, by name); fails or leaves tables out when the server doesn't say */
  tableSizes: (connectionId: string, database: string, schema: string) =>
    invoke<Record<string, number>>("table_sizes", { connectionId, database, schema }),
  tableStorage: (connectionId: string, database: string, schema: string, table: string) =>
    invoke<TableStorage>("table_storage", { connectionId, database, schema, table }),

  /** `record`: run by the user, so it goes to the history (automatic runs, like opening a table, don't) */
  runQuery: (request: { tabId: string; connectionId: string; database: string; sql: string; record: boolean }) =>
    invoke<QueryResult>("run_query", { request }),
  cancelQuery: (tabId: string) => invoke<void>("cancel_query", { tabId }),
  applyChanges: (request: {
    tabId: string;
    connectionId: string;
    database: string;
    schema: string;
    table: string;
    changes: RowChange[];
  }) => invoke<number>("apply_changes", { request }),
  closeTab: (tabId: string) => invoke<void>("close_tab", { tabId }),
  /** Language of the native UI (macOS menu, file dialogs) */
  setLanguage: (language: string) => invoke<void>("set_language", { language }),
  /** Opens the file dialog for a SQLite database (starting next to `current`); returns the path, or null if cancelled */
  pickSqliteFile: (current: string | null) => invoke<string | null>("pick_sqlite_file", { current }),
  pickCertificateFile: (current: string | null) => invoke<string | null>("pick_certificate_file", { current }),
  /** Query history, newest first; `search` filters by SQL or database */
  listHistory: (search: string | null) => invoke<HistoryEntry[]>("list_history", { search }),
  clearHistory: () => invoke<void>("clear_history"),
  deleteHistoryEntry: (id: number) => invoke<void>("delete_history_entry", { id }),
  /** Saved queries (of one connection, or all), by name */
  listSavedQueries: (connectionId: string | null) => invoke<SavedQuery[]>("list_saved_queries", { connectionId }),
  /** Creates a saved query (`id: null`) or updates one */
  saveQuery: (query: { id: string | null; connectionId: string; database: string; name: string; sql: string }) =>
    invoke<SavedQuery>("save_query", { query }),
  renameSavedQuery: (id: string, name: string) => invoke<SavedQuery>("rename_saved_query", { id, name }),
  deleteSavedQuery: (id: string) => invoke<void>("delete_saved_query", { id }),
  /** Opens the save dialog and writes `<fileName>.svg`; returns the path, or null if cancelled */
  exportSvg: (fileName: string, svg: string) => invoke<string | null>("export_svg", { fileName, svg }),
  /** Opens the save dialog and writes `<fileName>.sql`; returns the path, or null if cancelled */
  exportSql: (fileName: string, sql: string) => invoke<string | null>("export_sql", { fileName, sql }),
  /** Opens the save dialog and writes the file; returns the path, or null if cancelled */
  exportResult: (request: {
    format: ExportFormat;
    fileName: string;
    columns: { name: string; category: ColumnCategory }[];
    rows: Cell[][];
  }) => invoke<string | null>("export_result", { request }),
};
