// Fake data to preview the UI in a regular browser (`pnpm dev`), without Tauri or a database.
// Only loaded in development and outside Tauri (see main.tsx).
import { mockIPC } from "@tauri-apps/api/mocks";

import { moveConnection } from "../lib/library";
import type { ConnectionConfig, Folder, Library, QueryResult, TableDetails, Tag } from "./api";

// Mutable, so saving, moving and deleting behave like the backend until the page reloads
let connections: ConnectionConfig[] = [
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
    tagId: "local",
  },
  {
    id: "stg",
    name: "Staging",
    engine: "postgres",
    host: "staging.internal",
    port: 5432,
    username: "app",
    database: "school",
    sslMode: "require",
    encrypt: false,
    trustCert: false,
    savePassword: true,
    folderId: "clients",
    tagId: "testing",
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
    folderId: "clients",
    tagId: "production",
    order: 1,
  },
];

const library: Library = {
  folders: [{ id: "clients", name: "Clients", order: 0, collapsed: false, color: "#3b82f6" }],
  tags: [
    { id: "production", name: "Production", color: "#ef4444", builtin: true },
    { id: "testing", name: "Testing", color: "#f59e0b", builtin: true },
    { id: "local", name: "Local", color: "#22c55e", builtin: true },
  ],
};

let nextId = 1;
const newId = () => `mock-${nextId++}`;

/** Same as the backend: ids for new entries, removed ones cleared from the connections */
function saveFolders(folders: Folder[]): Library {
  const next = [...folders]
    .sort((a, b) => a.order - b.order)
    .map((folder, order) => ({
      ...folder,
      id: folder.id || newId(),
      name: folder.name.trim() || "New folder",
      color: folder.color || "#6b7280",
      order,
    }));
  const kept = new Set(next.map((folder) => folder.id));
  connections = connections.map((c) => (c.folderId && !kept.has(c.folderId) ? { ...c, folderId: null } : c));
  library.folders = next;
  return structuredClone(library);
}

function saveTags(tags: Tag[]): Library {
  const next = tags.map((tag) => ({
    ...tag,
    id: tag.id || newId(),
    builtin: library.tags.some((old) => old.id === tag.id && old.builtin),
  }));
  const kept = new Set(next.map((tag) => tag.id));
  connections = connections.map((c) => (c.tagId && !kept.has(c.tagId) ? { ...c, tagId: null } : c));
  library.tags = next;
  return structuredClone(library);
}

function saveConnection(connection: ConnectionConfig): ConnectionConfig {
  const existing = connections.find((c) => c.id === connection.id);
  if (existing) {
    const saved = { ...connection, folderId: existing.folderId, order: existing.order };
    connections = connections.map((c) => (c.id === saved.id ? saved : c));
    return saved;
  }
  const folderId = connection.folderId ?? null;
  const order = connections.filter((c) => (c.folderId ?? null) === folderId).length;
  const saved = { ...connection, id: newId(), folderId, order };
  connections = [...connections, saved];
  return saved;
}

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
        return structuredClone(connections);
      case "get_library":
        return structuredClone(library);
      case "save_folders":
        return saveFolders(a.folders);
      case "save_tags":
        return saveTags(a.tags);
      case "move_connection":
        connections = moveConnection(connections, a.id, a.folderId, a.index);
        return structuredClone(connections);
      case "delete_connection":
        connections = connections.filter((c) => c.id !== a.id);
        return null;
      case "list_databases":
        return a.connectionId === "ms" ? ["school_prod", "master"] : ["postgres", "school"];
      case "list_schemas":
        return a.connectionId === "ms" ? ["dbo", "security"] : ["public", "auth", "storage", "information_schema"];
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
      case "export_result":
        return `~/Downloads/${a.request.fileName}.${a.request.format}`;
      case "apply_changes":
        return a.request.changes.length;
      case "test_connection":
        return "PostgreSQL 17.2 on aarch64-apple-darwin";
      case "save_connection":
        return saveConnection(a.connection);
      default:
        return null;
    }
  });
}
