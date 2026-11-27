import type { ConnectionConfig, Engine } from "../api/api";

/** What differs between engines. A `Record<Engine, …>`, so a new engine can't silently fall into another one's branch. */
type EngineInfo = {
  label: string;
  /** Database to open when the connection doesn't name one */
  defaultDatabase: string;
  /** Schema of unqualified names (autocompletion) */
  defaultSchema: string;
  /** sql-formatter dialect */
  formatter: "postgresql" | "transactsql" | "sqlite";
  /** Default port and user for server engines; `null` for a database file */
  server: { port: number; user: string } | null;
};

export const ENGINES: Record<Engine, EngineInfo> = {
  postgres: {
    label: "PostgreSQL",
    defaultDatabase: "postgres",
    defaultSchema: "public",
    formatter: "postgresql",
    server: { port: 5432, user: "postgres" },
  },
  sqlserver: {
    label: "SQL Server",
    defaultDatabase: "master",
    defaultSchema: "dbo",
    formatter: "transactsql",
    server: { port: 1433, user: "sa" },
  },
  // A file is a single database (`main`) whose tables hang directly from it
  sqlite: {
    label: "SQLite",
    defaultDatabase: "main",
    defaultSchema: "main",
    formatter: "sqlite",
    server: null,
  },
};

/** Order of the engine picker in the connection dialog */
export const ENGINE_ORDER: readonly Engine[] = ["postgres", "sqlserver", "sqlite"];

export function isFileEngine(engine: Engine): boolean {
  return ENGINES[engine].server === null;
}

/** Database opened first (and expanded in the tree) */
export function defaultDatabase(connection: Pick<ConnectionConfig, "engine" | "database">): string {
  if (isFileEngine(connection.engine)) return ENGINES[connection.engine].defaultDatabase;
  return connection.database.trim() || ENGINES[connection.engine].defaultDatabase;
}

/** Last part of a file path, with `/` or `\` separators (Windows paths) */
export function fileName(path: string): string {
  const trimmed = path.trim().replace(/[/\\]+$/, "");
  return trimmed.split(/[/\\]/).pop() ?? "";
}

/** The file and its folder, `…/folder/file.db`, for narrow places (the full path goes in a tooltip) */
export function shortPath(path: string): string {
  const trimmed = path.trim();
  const separator = trimmed.includes("\\") && !trimmed.includes("/") ? "\\" : "/";
  const parts = trimmed.split(/[/\\]/).filter(Boolean);
  if (parts.length <= 2) return trimmed;
  return `…${separator}${parts.slice(-2).join(separator)}`;
}

/** Second line of a connection in the tree: `host:port`, or the file of a SQLite connection */
export function connectionSubtitle(connection: ConnectionConfig): string {
  if (isFileEngine(connection.engine)) return shortPath(connection.path ?? "");
  return `${connection.host}:${connection.port}`;
}
