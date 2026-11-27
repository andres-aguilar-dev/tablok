import { invoke } from "@tauri-apps/api/core";

export type Engine = "postgres" | "sqlserver";
export type SslMode = "disable" | "prefer" | "require";

export type ConnectionConfig = {
  id: string;
  name: string;
  engine: Engine;
  host: string;
  port: number;
  username: string;
  database: string;
  sslMode: SslMode;
  encrypt: boolean;
  trustCert: boolean;
  savePassword: boolean;
};

export type ObjectKind = "table" | "view" | "materialized_view" | "foreign_table";

export type DbObject = { name: string; kind: ObjectKind };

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

export type CellValue = { column: string; value: Cell };
export type RowChange = { key: CellValue[]; values: CellValue[] };

/** How saved passwords are unlocked on this platform */
export type UnlockMethod = "touchId" | "windowsHello" | "none";

/** Whether the unlock gate for saved passwords (Touch ID / Windows Hello) works on this machine */
export type UnlockStatus = {
  method: UnlockMethod;
  /** The gate works here (macOS: with Touch ID or the Mac password; Windows: Windows Hello is set up) */
  supported: boolean;
  /** Touch ID is available, otherwise the Mac password is asked (Windows: Windows Hello is ready) */
  biometrics: boolean;
  /** Why it isn't available, as reported by the system */
  detail: string | null;
};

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
  testConnection: (connection: ConnectionConfig, password: string | null) =>
    invoke<string>("test_connection", { connection, password }),
  unlockConnection: (id: string, password: string) => invoke<void>("unlock_connection", { id, password }),
  disconnect: (id: string) => invoke<void>("disconnect", { id }),
  unlockStatus: () => invoke<UnlockStatus>("unlock_status"),
  setUnlockRequired: (required: boolean) => invoke<void>("set_unlock_required", { required }),

  listDatabases: (connectionId: string) => invoke<string[]>("list_databases", { connectionId }),
  listSchemas: (connectionId: string, database: string) => invoke<string[]>("list_schemas", { connectionId, database }),
  listObjects: (connectionId: string, database: string, schema: string) =>
    invoke<DbObject[]>("list_objects", { connectionId, database, schema }),
  tableDetails: (connectionId: string, database: string, schema: string, table: string) =>
    invoke<TableDetails>("table_details", { connectionId, database, schema, table }),

  runQuery: (request: { tabId: string; connectionId: string; database: string; sql: string }) =>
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
  /** Opens the save dialog and writes the .xlsx; returns the path, or null if cancelled */
  exportXlsx: (request: { fileName: string; columns: { name: string; numeric: boolean }[]; rows: Cell[][] }) =>
    invoke<string | null>("export_xlsx", { request }),
};
