// Fake data to preview the UI in a regular browser (`pnpm dev`), without Tauri or a database.
// Only loaded in development and outside Tauri (see main.tsx).
import { mockIPC } from "@tauri-apps/api/mocks";

import { isWindows } from "../lib/platform";
import type { ConnectionConfig, QueryResult, TableDetails } from "./api";

const connections: ConnectionConfig[] = [
  {
    id: "pg",
    name: "PostgreSQL",
    engine: "postgres",
    host: "localhost",
    port: 5432,
    username: "postgres",
    database: "school",
    sslMode: "prefer",
    encrypt: false,
    trustCert: false,
    savePassword: true,
  },
  {
    id: "ms",
    name: "SQL Server",
    engine: "sqlserver",
    host: "localhost",
    port: 1433,
    username: "sa",
    database: "school_prod",
    sslMode: "prefer",
    encrypt: true,
    trustCert: true,
    savePassword: true,
  },
];

const names = [
  "Emma Johnson",
  "Liam Smith",
  "Olivia Brown",
  "Noah Davis",
  "Ava Wilson",
  "James Miller",
  "Sophia Taylor",
  "Lucas Anderson",
  "Mia Thomas",
  "Ethan Moore",
  "Isabella Clark",
  "Mason Lewis",
  "Charlotte Walker",
  "Henry Hall",
  "Amelia Young",
];

function users(): QueryResult {
  const rows = Array.from({ length: 100 }, (_, i) => {
    const id = i + 1;
    const name = names[(id - 1) % names.length];
    const email = `${name.split(" ")[0].toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")}${id > 15 ? id : ""}@example.com`;
    return [
      String(id),
      name,
      email,
      String((id % 3) + 1),
      id % 6 === 4 ? "false" : "true",
      id % 5 === 0 ? null : `2024-01-${String((id % 28) + 1).padStart(2, "0")} 08:23:12`,
      "2024-10-01 14:10:01",
    ];
  });
  const source = (column: string) => ({ schema: "public", table: "users", column });
  return {
    kind: "rows",
    columns: [
      { name: "id", typeName: "int4", category: "number", source: source("id") },
      { name: "name", typeName: "varchar", category: "text", source: source("name") },
      { name: "email", typeName: "varchar", category: "text", source: source("email") },
      { name: "role_id", typeName: "int4", category: "number", source: source("role_id") },
      { name: "is_active", typeName: "bool", category: "bool", source: source("is_active") },
      { name: "created_at", typeName: "timestamptz", category: "datetime", source: source("created_at") },
      { name: "updated_at", typeName: "timestamptz", category: "datetime", source: source("updated_at") },
    ],
    rows,
    hasMore: false,
    rowsAffected: null,
    elapsedMs: 25,
    messages: [],
  };
}

const details: TableDetails = {
  schema: "public",
  name: "users",
  kind: "table",
  rowEstimate: 240,
  sizeBytes: 98304,
  comment: "Platform users",
  columns: [
    {
      name: "id",
      dataType: "integer",
      nullable: false,
      default: "nextval('users_id_seq'::regclass)",
      isPrimaryKey: true,
      isIdentity: false,
      isGenerated: false,
      comment: null,
    },
    {
      name: "name",
      dataType: "character varying(100)",
      nullable: false,
      default: null,
      isPrimaryKey: false,
      isIdentity: false,
      isGenerated: false,
      comment: "Full name",
    },
    {
      name: "email",
      dataType: "character varying(150)",
      nullable: false,
      default: null,
      isPrimaryKey: false,
      isIdentity: false,
      isGenerated: false,
      comment: null,
    },
    {
      name: "role_id",
      dataType: "integer",
      nullable: true,
      default: null,
      isPrimaryKey: false,
      isIdentity: false,
      isGenerated: false,
      comment: null,
    },
    {
      name: "is_active",
      dataType: "boolean",
      nullable: false,
      default: "true",
      isPrimaryKey: false,
      isIdentity: false,
      isGenerated: false,
      comment: null,
    },
    {
      name: "created_at",
      dataType: "timestamp with time zone",
      nullable: true,
      default: "now()",
      isPrimaryKey: false,
      isIdentity: false,
      isGenerated: false,
      comment: null,
    },
    {
      name: "updated_at",
      dataType: "timestamp with time zone",
      nullable: true,
      default: "now()",
      isPrimaryKey: false,
      isIdentity: false,
      isGenerated: false,
      comment: null,
    },
  ],
  indexes: [
    {
      name: "users_pkey",
      columns: "id",
      isUnique: true,
      isPrimary: true,
      method: "btree",
      definition: "CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id)",
    },
    {
      name: "users_email_key",
      columns: "email",
      isUnique: true,
      isPrimary: false,
      method: "btree",
      definition: "CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email)",
    },
  ],
  foreignKeys: [
    {
      name: "users_role_id_fkey",
      columns: "role_id",
      refSchema: "public",
      refTable: "roles",
      refColumns: "id",
      onUpdate: "NO ACTION",
      onDelete: "SET NULL",
    },
  ],
};

const tables = ["activities", "classrooms", "enrollments", "grades", "students", "teachers", "users", "roles"];

export function installMock() {
  mockIPC(async (cmd, args) => {
    // biome-ignore lint/suspicious/noExplicitAny: mock IPC args are loosely typed on purpose
    const a = (args ?? {}) as Record<string, any>;
    await new Promise((resolve) => setTimeout(resolve, 120));
    switch (cmd) {
      case "list_connections":
        return connections;
      case "list_databases":
        return a.connectionId === "pg" ? ["postgres", "school"] : ["school_prod", "master"];
      case "list_schemas":
        return a.connectionId === "pg" ? ["public", "auth", "storage", "information_schema"] : ["dbo", "security"];
      case "list_objects":
        return [...tables.map((name) => ({ name, kind: "table" })), { name: "active_students", kind: "view" }];
      case "table_details":
        return { ...details, schema: a.schema, name: a.table };
      case "run_query":
        if (/^\s*update/i.test(a.request.sql)) {
          return {
            kind: "command",
            columns: [],
            rows: [],
            hasMore: false,
            rowsAffected: 3,
            elapsedMs: 4,
            messages: ["Statement 1: 3 row(s)"],
          };
        }
        return users();
      case "export_xlsx":
        return `~/Downloads/${a.request.fileName}.xlsx`;
      case "apply_changes":
        return a.request.changes.length;
      case "test_connection":
        return "PostgreSQL 17.2 on aarch64-apple-darwin";
      case "save_connection":
        return { ...a.connection, id: a.connection.id || "new" };
      case "unlock_status":
        return { method: isWindows ? "windowsHello" : "touchId", supported: true, biometrics: true, detail: null };
      case "set_unlock_required":
        return null;
      default:
        return null;
    }
  });
}
