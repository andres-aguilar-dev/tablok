# Architecture

## Tech stack

| Area       | Technology                                                     |
| ---------- | -------------------------------------------------------------- |
| App        | Tauri 2 (Rust) + React 19 + TypeScript + Vite                  |
| PostgreSQL | `tokio-postgres` + `postgres-native-tls`                       |
| SQL Server | `tiberius` (rustls on macOS, native TLS / SChannel on Windows) |
| SQLite     | `rusqlite` (bundled SQLite, compiled into the app)             |
| Passwords  | macOS Keychain / Windows Credential Manager (`keyring-core`)   |
| SQL editor | CodeMirror 6 (`@uiw/react-codemirror`, `@codemirror/lang-sql`) |
| Data grid  | Glide Data Grid                                                |
| Diagram    | ELK (`elkjs`, EPL-2.0) for the layout, loaded on first use     |
| UI         | Tailwind 4, lucide-react, react-resizable-panels               |
| State      | zustand + TanStack Query                                       |

## Project structure

```
src/                      React frontend
  api/                    Tauri commands, TanStack Query hooks, browser mock data
  stores/                 zustand stores (workspace tabs, folders and tags, settings, toasts)
  lib/                    pure logic (SQL, filters, DDL, foreign keys, production safety, sessions…)
  i18n/                   English and Spanish catalogues
  components/             UI by feature: sidebar, query, diagram, dialogs, shell, ui
src-tauri/src/            Rust backend
  commands.rs             Tauri commands
  db.rs, db/              sessions, Postgres, SQL Server and SQLite drivers
  config.rs               saved connections, backups, password store
  library.rs              sidebar folders and connection tags
  appdb.rs                tablok.db (SQLite): schema versions, query history
  saved_queries.rs        saved queries in tablok.db
  diagrams.rs             saved schema diagrams in tablok.db (one per schema)
  sql.rs, export.rs       statement splitting, Excel / CSV / JSON export
  i18n.rs                 language of the native menu and dialogs
```
