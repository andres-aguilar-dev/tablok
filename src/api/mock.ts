// Fake data to preview the UI in a regular browser (`pnpm dev`), without Tauri or a database.
// Only loaded in development and outside Tauri (see main.tsx).
import { mockIPC } from "@tauri-apps/api/mocks";

import { moveConnection } from "../lib/library";
import type {
  ConnectionConfig,
  Folder,
  HistoryEntry,
  Library,
  QueryResult,
  SavedQuery,
  SchemaGraph,
  TableDetails,
  Tag,
} from "./api";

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
    id: "lite",
    name: "Chinook",
    engine: "sqlite",
    host: "",
    port: 0,
    username: "",
    database: "",
    path: "/Users/me/Data/chinook.sqlite",
    readOnly: false,
    sslMode: "prefer",
    encrypt: false,
    trustCert: false,
    savePassword: false,
    tagId: "local",
    order: 1,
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

const BUILTIN_TAGS: Tag[] = [
  { id: "production", name: "Production", color: "#ef4444", builtin: true },
  { id: "testing", name: "Testing", color: "#f59e0b", builtin: true },
  { id: "local", name: "Local", color: "#22c55e", builtin: true },
];

const library: Library = {
  folders: [{ id: "clients", name: "Clients", order: 0, collapsed: false, color: "#3b82f6" }],
  tags: structuredClone(BUILTIN_TAGS),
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

/** Same as the backend: the built-in tags stay as they ship, first */
function saveTags(tags: Tag[]): Library {
  const custom = tags
    .filter((tag) => !BUILTIN_TAGS.some((fixed) => fixed.id === tag.id))
    .map((tag) => ({ ...tag, id: tag.id || newId(), builtin: false }));
  const next = [...structuredClone(BUILTIN_TAGS), ...custom];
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

// SQLite (`lite`): a single `main` database with declared types, a rowid key and a BLOB column
const SQLITE_TABLES = ["albums", "artists", "customers", "invoice_items", "invoices", "tracks"];

const songs = ["Intro", "Highway", "Blue Room", "Night Train", "Paper Moon", "Static", "Lanterns", "Undertow"];

function sqliteRows(table: string): QueryResult {
  const source = (column: string) => ({ schema: "main", table, column });
  const rows = Array.from({ length: 60 }, (_, i) => {
    const id = i + 1;
    return [
      String(id),
      `${songs[i % songs.length]}${id > songs.length ? ` (Take ${Math.ceil(id / songs.length)})` : ""}`,
      String((i % 12) + 1),
      String(180_000 + ((id * 7919) % 240_000)),
      id % 4 === 0 ? "1.29" : "0.99",
      id % 5 === 0 ? null : `0x89504E470D0A1A0A${String(id).padStart(4, "0")}`,
      id % 7 === 0 ? "true" : "false",
    ];
  });
  return {
    kind: "rows",
    columns: [
      { name: "TrackId", typeName: "INTEGER", category: "number", source: source("TrackId") },
      { name: "Name", typeName: "NVARCHAR(200)", category: "text", source: source("Name") },
      { name: "AlbumId", typeName: "INTEGER", category: "number", source: source("AlbumId") },
      { name: "Milliseconds", typeName: "INTEGER", category: "number", source: source("Milliseconds") },
      { name: "UnitPrice", typeName: "NUMERIC(10,2)", category: "number", source: source("UnitPrice") },
      { name: "Cover", typeName: "BLOB", category: "binary", source: source("Cover") },
      { name: "Explicit", typeName: "BOOLEAN", category: "bool", source: source("Explicit") },
    ],
    rows,
    hasMore: false,
    rowsAffected: null,
    elapsedMs: 3,
    messages: [],
  };
}

function sqliteColumn(name: string, dataType: string, extra: Partial<TableDetails["columns"][number]> = {}) {
  return {
    name,
    dataType,
    nullable: true,
    default: null,
    isPrimaryKey: false,
    isIdentity: false,
    isGenerated: false,
    comment: null,
    ...extra,
  };
}

const sqliteDetails: TableDetails = {
  schema: "main",
  name: "tracks",
  kind: "table",
  rowEstimate: 3503,
  sizeBytes: null,
  comment: null,
  columns: [
    sqliteColumn("TrackId", "INTEGER", { nullable: false, isPrimaryKey: true, isIdentity: true }),
    sqliteColumn("Name", "NVARCHAR(200)", { nullable: false }),
    sqliteColumn("AlbumId", "INTEGER"),
    sqliteColumn("Milliseconds", "INTEGER", { nullable: false }),
    sqliteColumn("UnitPrice", "NUMERIC(10,2)", { nullable: false, default: "0.99" }),
    sqliteColumn("Cover", "BLOB"),
    sqliteColumn("Explicit", "BOOLEAN", { nullable: false, default: "0" }),
  ],
  indexes: [
    {
      name: "IFK_TrackAlbumId",
      columns: "AlbumId",
      isUnique: false,
      isPrimary: false,
      method: "btree",
      definition: "CREATE INDEX IFK_TrackAlbumId ON tracks (AlbumId)",
    },
  ],
  foreignKeys: [
    {
      name: "(AlbumId) → albums",
      columns: "AlbumId",
      refSchema: "main",
      refTable: "albums",
      refColumns: "AlbumId",
      onUpdate: "NO ACTION",
      onDelete: "CASCADE",
    },
  ],
};

/** Columns of a diagram table: `name` or `name:type`, with the primary key marked by a leading `*` */
function graphTable(name: string, columns: string[]) {
  return {
    name,
    columns: columns.map((spec) => {
      const [column, dataType = "integer"] = spec.replace("*", "").split(":");
      return { name: column, dataType, isPrimaryKey: spec.startsWith("*") };
    }),
  };
}

const graphKey = (table: string, columns: string[], refTable: string, refColumns = ["id"]) => ({
  table,
  columns,
  refTable,
  refColumns,
});

const schoolGraph: SchemaGraph = {
  tables: [
    graphTable("activities", ["*id", "course_id", "teacher_id", "title:varchar(120)", "due_at:timestamptz"]),
    graphTable("classrooms", ["*id", "building:text", "number:smallint", "head_teacher_id"]),
    graphTable("courses", ["*id", "*code:varchar(10)", "title:text", "classroom_id"]),
    graphTable("enrollments", ["*student_id", "*course_id", "course_code:varchar(10)", "enrolled_at:date"]),
    graphTable("grades", ["*id", "student_id", "activity_id", "score:numeric(5,2)", "graded_by"]),
    graphTable("students", ["*id", "name:text", "email:citext", "mentor_id", "classroom_id"]),
    graphTable("teachers", ["*id", "user_id", "name:text", "hired_on:date"]),
    graphTable("users", ["*id", "email:citext", "role_id", "created_at:timestamptz"]),
    graphTable("roles", ["*id", "name:text"]),
    graphTable("settings", ["*key:text", "value:jsonb"]),
  ],
  foreignKeys: [
    graphKey("activities", ["course_id"], "courses"),
    graphKey("activities", ["teacher_id"], "teachers"),
    graphKey("classrooms", ["head_teacher_id"], "teachers"),
    graphKey("courses", ["classroom_id"], "classrooms"),
    graphKey("enrollments", ["student_id"], "students"),
    graphKey("enrollments", ["course_id", "course_code"], "courses", ["id", "code"]),
    graphKey("grades", ["student_id"], "students"),
    graphKey("grades", ["activity_id"], "activities"),
    graphKey("grades", ["graded_by"], "teachers"),
    graphKey("students", ["mentor_id"], "students"),
    graphKey("students", ["classroom_id"], "classrooms"),
    graphKey("teachers", ["user_id"], "users"),
    graphKey("users", ["role_id"], "roles"),
  ],
};

/** Saved diagrams, by "connection/database/schema" (until the page reloads) */
const diagrams = new Map<string, string>();

const chinookGraph: SchemaGraph = {
  tables: [
    graphTable("albums", ["*AlbumId:INTEGER", "Title:NVARCHAR(160)", "ArtistId:INTEGER"]),
    graphTable("artists", ["*ArtistId:INTEGER", "Name:NVARCHAR(120)"]),
    graphTable("customers", ["*CustomerId:INTEGER", "FirstName:NVARCHAR(40)", "Email:NVARCHAR(60)"]),
    graphTable("invoice_items", ["*InvoiceLineId:INTEGER", "InvoiceId:INTEGER", "TrackId:INTEGER", "Quantity:INTEGER"]),
    graphTable("invoices", ["*InvoiceId:INTEGER", "CustomerId:INTEGER", "Total:NUMERIC(10,2)"]),
    graphTable("tracks", ["*TrackId:INTEGER", "Name:NVARCHAR(200)", "AlbumId:INTEGER", "Milliseconds:INTEGER"]),
  ],
  foreignKeys: [
    graphKey("albums", ["ArtistId"], "artists", ["ArtistId"]),
    graphKey("invoice_items", ["InvoiceId"], "invoices", ["InvoiceId"]),
    graphKey("invoice_items", ["TrackId"], "tracks", ["TrackId"]),
    graphKey("invoices", ["CustomerId"], "customers", ["CustomerId"]),
    graphKey("tracks", ["AlbumId"], "albums", ["AlbumId"]),
  ],
};

// Query history (`tablok.db` in the app): a few runs today, yesterday and earlier, one failed and one
// of a connection that was deleted since
const minute = 60_000;
const day = 24 * 60 * minute;
let history: HistoryEntry[] = [
  ["pg", "school", "SELECT * FROM public.users WHERE is_active ORDER BY created_at DESC LIMIT 50;", 4 * minute, true],
  [
    "lite",
    "main",
    "SELECT Name, Milliseconds / 1000 AS seconds\nFROM tracks\nWHERE AlbumId = 3\nORDER BY seconds DESC;",
    38 * minute,
    true,
  ],
  ["ms", "school_prod", "UPDATE dbo.grades SET score = 9.5 WHERE student_id = 1042;", 2 * 60 * minute, true],
  ["pg", "school", "SELECT * FROM enrolments;", 3 * 60 * minute, false],
  [
    "stg",
    "school",
    "SELECT c.name, count(*) AS students\nFROM classrooms c\nJOIN enrollments e ON e.classroom_id = c.id\nGROUP BY c.name\nORDER BY students DESC;",
    day + 40 * minute,
    true,
  ],
  [
    "old",
    "analytics",
    "SELECT date_trunc('week', created_at) AS week, count(*) FROM events GROUP BY 1;",
    day + 5 * 60 * minute,
    true,
  ],
  ["pg", "postgres", "SELECT version();", 4 * day, true],
].map(([connectionId, database, sql, ago, ok], i) => ({
  id: 100 - i,
  connectionId: connectionId as string,
  database: database as string,
  sql: sql as string,
  executedAt: Date.now() - (ago as number),
  ok: ok as boolean,
}));

/** Same as the backend: a consecutive duplicate only updates the newest entry; the last 100 are kept */
function recordHistory(connectionId: string, database: string, sql: string, ok: boolean) {
  const text = sql.trim();
  if (!text) return;
  const [newest] = history;
  if (newest && newest.connectionId === connectionId && newest.database === database && newest.sql === text) {
    history = [{ ...newest, executedAt: Date.now(), ok }, ...history.slice(1)];
  } else {
    const id = Math.max(0, ...history.map((e) => e.id)) + 1;
    history = [{ id, connectionId, database, sql: text, executedAt: Date.now(), ok }, ...history].slice(0, 100);
  }
}

function listHistory(search: string | null): HistoryEntry[] {
  const needle = (search ?? "").trim().toLowerCase();
  return structuredClone(
    history.filter((e) => !needle || e.sql.toLowerCase().includes(needle) || e.database.toLowerCase().includes(needle)),
  );
}

// Saved queries (`tablok.db` in the app), listed by name like the backend
let savedQueries: SavedQuery[] = [
  {
    id: "saved-1",
    connectionId: "pg",
    database: "school",
    name: "Active users by role",
    sql: "-- Active users by role\nSELECT role_id, count(*) AS users\nFROM public.users\nWHERE is_active\nGROUP BY role_id\nORDER BY users DESC;",
    createdAt: Date.now() - 6 * day,
    updatedAt: Date.now() - 2 * day,
  },
  {
    id: "saved-2",
    connectionId: "pg",
    database: "school",
    name: "Students without grades",
    sql: "SELECT s.*\nFROM students s\nLEFT JOIN grades g ON g.student_id = s.id\nWHERE g.id IS NULL;",
    createdAt: Date.now() - 3 * day,
    updatedAt: Date.now() - 3 * day,
  },
  {
    id: "saved-3",
    connectionId: "lite",
    database: "main",
    name: "Longest tracks",
    sql: "SELECT Name, Milliseconds / 1000 AS seconds\nFROM tracks\nORDER BY Milliseconds DESC\nLIMIT 20;",
    createdAt: Date.now() - day,
    updatedAt: Date.now() - day,
  },
];

const byName = (queries: SavedQuery[]) =>
  [...queries].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

function saveQuery(query: { id: string | null } & Pick<SavedQuery, "connectionId" | "database" | "name" | "sql">) {
  const name = query.name.trim();
  if (!name) throw "The saved query needs a name";
  const now = Date.now();
  const existing = savedQueries.find((q) => q.id === query.id);
  if (query.id && !existing) throw "The saved query no longer exists";
  const saved: SavedQuery = existing
    ? { ...existing, ...query, id: existing.id, name, updatedAt: now }
    : { ...query, id: newId(), name, createdAt: now, updatedAt: now };
  savedQueries = [...savedQueries.filter((q) => q.id !== saved.id), saved];
  return structuredClone(saved);
}

function renameSavedQuery(id: string, name: string) {
  const existing = savedQueries.find((q) => q.id === id);
  if (!existing) throw "The saved query no longer exists";
  return saveQuery({ ...existing, name });
}

/** Table named after FROM in a mock query (quoted or not) */
function fromTable(sql: string, fallback: string): string {
  return /\bfrom\s+(?:"([^"]+)"|(\w+))/i.exec(sql)?.slice(1).find(Boolean) ?? fallback;
}

function runQuery(request: { connectionId: string; sql: string }): QueryResult {
  if (/^\s*update/i.test(request.sql)) {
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
  // The row a users.role_id foreign key points to
  if (/FROM\s+public\.roles\b/i.test(request.sql)) {
    const roles = [
      ["1", "Admin", "Full access to every school"],
      ["2", "Teacher", "Classes, grades and attendance"],
      ["3", "Student", "Own courses and grades"],
    ];
    const id = request.sql.match(/\bid\s*=\s*'?(\d+)/i)?.[1];
    const source = (column: string) => ({ schema: "public", table: "roles", column });
    return {
      kind: "rows",
      columns: [
        { name: "id", typeName: "int4", category: "number", source: source("id") },
        { name: "name", typeName: "varchar", category: "text", source: source("name") },
        { name: "description", typeName: "text", category: "text", source: source("description") },
      ],
      rows: id ? roles.filter((role) => role[0] === id) : roles,
      hasMore: false,
      rowsAffected: null,
      elapsedMs: 3,
      messages: [],
    };
  }
  if (request.connectionId === "lite") return sqliteRows(fromTable(request.sql, "tracks"));
  return users();
}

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
        savedQueries = savedQueries.filter((q) => q.connectionId !== a.id);
        return null;
      case "list_databases":
        if (a.connectionId === "lite") return ["main"];
        return a.connectionId === "ms" ? ["school_prod", "master"] : ["postgres", "school"];
      case "list_schemas":
        if (a.connectionId === "lite") return ["main"];
        return a.connectionId === "ms" ? ["dbo", "security"] : ["public", "auth", "storage", "information_schema"];
      case "list_objects":
        if (a.connectionId === "lite") {
          return [...SQLITE_TABLES.map((name) => ({ name, kind: "table" })), { name: "top_tracks", kind: "view" }];
        }
        return [...tables.map((name) => ({ name, kind: "table" })), { name: "active_students", kind: "view" }];
      case "table_details":
        if (a.connectionId === "lite") {
          return { ...sqliteDetails, name: a.table, kind: a.table === "top_tracks" ? "view" : "table" };
        }
        return { ...details, schema: a.schema, name: a.table };
      case "get_diagram":
        return diagrams.get(`${a.connectionId}/${a.database}/${a.schema}`) ?? null;
      case "save_diagram":
        diagrams.set(`${a.connectionId}/${a.database}/${a.schema}`, a.layout);
        return null;
      case "delete_diagram":
        diagrams.delete(`${a.connectionId}/${a.database}/${a.schema}`);
        return null;
      case "export_svg":
        return `/Users/me/Documents/${a.fileName}.svg`;
      case "schema_graph":
        return structuredClone(a.connectionId === "lite" ? chinookGraph : schoolGraph);
      case "set_language":
        return null;
      case "table_sizes":
        // Deterministic sizes from the names, from a few KB to a couple of GB
        return Object.fromEntries(
          (a.connectionId === "lite" ? SQLITE_TABLES : tables).map((name, i) => [
            name,
            8192 * 7 ** ((i % 5) + 1) * (name.length + 1),
          ]),
        );
      case "table_storage":
        return {
          total: 48_234_496,
          data: 31_457_280,
          indexes: 12_582_912,
          external: 4_194_304,
          rows: 182_340,
          indexSizes: [
            { name: `${a.table}_pkey`, bytes: 6_291_456 },
            { name: `${a.table}_email_key`, bytes: 4_194_304 },
            { name: `${a.table}_role_id_idx`, bytes: 2_097_152 },
          ],
        };
      case "pick_sqlite_file":
        return "/Users/me/Data/chinook.sqlite";
      case "pick_certificate_file":
        return "/Users/me/Certs/root-ca.pem";
      case "run_query": {
        const { connectionId, database, sql, record } = a.request;
        // A query on a table that doesn't exist fails, like a real server would
        const failed = /\benrolments\b|\bnope\b/i.test(sql);
        if (record) recordHistory(connectionId, database, sql, !failed);
        if (failed)
          throw `relation "${/\benrolments\b/i.test(sql) ? "enrolments" : "nope"}" does not exist\nCode: 42P01`;
        return runQuery(a.request);
      }
      case "list_history":
        return listHistory(a.search);
      case "clear_history":
        history = [];
        return null;
      case "delete_history_entry":
        history = history.filter((e) => e.id !== a.id);
        return null;
      case "list_saved_queries":
        return structuredClone(
          byName(savedQueries.filter((q) => !a.connectionId || q.connectionId === a.connectionId)),
        );
      case "save_query":
        return saveQuery(a.query);
      case "rename_saved_query":
        return renameSavedQuery(a.id, a.name);
      case "delete_saved_query":
        savedQueries = savedQueries.filter((q) => q.id !== a.id);
        return null;
      case "export_sql":
        return `~/Documents/${a.fileName}.sql`;
      case "export_result":
        return `~/Downloads/${a.request.fileName}.${a.request.format}`;
      case "apply_changes":
        return a.request.changes.length;
      case "test_connection":
        if (a.connection.engine === "sqlite") return "SQLite 3.50.4";
        return "PostgreSQL 17.2 on aarch64-apple-darwin";
      case "save_connection":
        return saveConnection(a.connection);
      default:
        return null;
    }
  });
}
