<p align="center"><img src="src-tauri/icons/128x128@2x.png" width="128" alt="Tablok logo" /></p>

# Tablok

[![CI](https://github.com/andres-aguilar-dev/tablok/actions/workflows/ci.yml/badge.svg)](https://github.com/andres-aguilar-dev/tablok/actions/workflows/ci.yml)

A PostgreSQL and SQL Server database viewer for macOS. Think DBeaver, stripped down to the essentials:

- Tree view of connections → databases → schemas → tables and views
- Click a table to open a tab with its default query on top and the data below
- Double-click a cell to edit it, then **Save changes** (⌘S) or **Discard**
- **Structure** view: columns, indexes, and foreign keys
- Multiple tabs and free-form queries (⌘↵ runs the selection, or everything)
- Settings (gear icon next to "Connections"): `SELECT *` or an explicit column list, and the default row limit (LIMIT / TOP)

## Tech stack

| Area       | Technology                                                     |
| ---------- | -------------------------------------------------------------- |
| App        | Tauri 2 (Rust) + React 19 + TypeScript + Vite                  |
| PostgreSQL | `tokio-postgres` + `postgres-native-tls`                       |
| SQL Server | `tiberius` (rustls)                                            |
| Passwords  | macOS Keychain (`keyring-core` + `apple-native-keyring-store`) |
| SQL editor | CodeMirror 6 (`@uiw/react-codemirror`, `@codemirror/lang-sql`) |
| Data grid  | Glide Data Grid                                                |
| UI         | Tailwind 4, lucide-react, react-resizable-panels               |
| State      | zustand + TanStack Query                                       |

## Requirements

- macOS 11+ (passwords are stored in the macOS Keychain)
- Node 26 and pnpm
- Rust (stable) — see the [Tauri prerequisites](https://tauri.app/start/prerequisites/)

## Commands

```bash
nvm use            # Node 26 (see .nvmrc)
pnpm install
pnpm tauri dev     # development
pnpm install-app   # macOS only: builds the app and installs it in /Applications
pnpm icons         # regenerates the app icon (scripts/make-icons.swift)
pnpm test          # frontend unit tests (Vitest); `cargo test` in src-tauri for the backend
pnpm lint          # Biome + Clippy
pnpm format        # Biome + rustfmt
```

`pnpm dev` starts only the frontend in the browser (port 1440) with mock data (`src/api/mock.ts`), which is handy for working on the UI without a database.

## How it works

- **Sessions**: one connection for the tree and one per tab, so a long-running query never blocks navigation. The ■ button cancels the running query (a cancel request in Postgres, an attention signal in SQL Server).
- **Rows**: you see whatever the query returns; the limit belongs in the SQL (LIMIT / TOP). As a safeguard, a SELECT fetches at most 10,000 rows (via a cursor in Postgres and `SET ROWCOUNT` in SQL Server). Any other statement or script runs as-is.
- **Editing**: only available when the result comes from a single table with a primary key and includes its key columns. Changes are saved in a single transaction using parameterized `UPDATE … WHERE pk = …` statements; if any UPDATE doesn't affect exactly one row, everything is rolled back.
- **Touch ID**: opening a connection whose password is saved in the Keychain asks for Touch ID (or your Mac password) once; disconnecting locks it again. Can be turned off in Settings.
- **Connections**: stored in `~/Library/Application Support/com.andres.tablok/connections.json`, without passwords. Before every change the previous version is copied to `backups/` next to it (the last 50 are kept).

## License

[MIT](LICENSE)
