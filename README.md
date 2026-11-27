<p align="center"><img src="assets/logo-wordmark.webp" width="420" alt="Tablok" /></p>

<p align="center">
  A fast, lightweight PostgreSQL, SQL Server and SQLite client for macOS and Windows.<br />
  Think DBeaver, stripped down to the essentials.
</p>

<p align="center">
  <a href="https://github.com/andres-aguilar-dev/tablok/actions/workflows/ci.yml"><img src="https://github.com/andres-aguilar-dev/tablok/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/andres-aguilar-dev/tablok/releases/latest"><img src="https://img.shields.io/github/v/release/andres-aguilar-dev/tablok?label=release" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tablok-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/tablok-light.webp" />
    <img src="docs/screenshots/tablok-light.webp" width="900" alt="Tablok: a table tab with the filter bar, table sizes in the sidebar and a foreign key's row" />
  </picture>
</p>

<details>
<summary>Light and dark side by side</summary>

| Light | Dark |
| ----- | ---- |
| <img src="docs/screenshots/tablok-light.webp" alt="Tablok in light mode" /> | <img src="docs/screenshots/tablok-dark.webp" alt="Tablok in dark mode" /> |

</details>

## What it does

### Connect and browse

- **PostgreSQL, SQL Server and SQLite**: connect to a server, or open a local `.sqlite` / `.db` file (optionally read-only)
- **Connection tree**: connections → databases → schemas → tables and views, with search, and each table's size on disk next to its name
- **Folders and tags**: group connections in colored folders (drag and drop to move or reorder them) and tag them Production, Testing, Local or with your own tags, so a production connection stands out in the tree, its tabs and the toolbar
- **Tabs come back**: the tabs you had open (their SQL, filters and sort) reopen on the next launch

### Look at a table without writing SQL

- **Table tabs**: click a table to open it with its query on top and its rows below
- **Filter bar**: column / operator / value rows (=, ≠, >, contains, starts with, is one of, is NULL…) joined with AND, run on the server. Values are checked against their column, and date, timestamp and time columns get a calendar / clock picker. Right-click a cell to filter by or exclude its value
- **Sort and pick columns**: click a column header to sort by it; right-click it to remove the column from the query (filters and sort are kept)
- **Foreign keys**: click a foreign key value to see the row it points to right next to the cell, or open that lookup in a new query
- **Structure, DDL and Storage**: columns, indexes and foreign keys; the table's CREATE TABLE to copy; and how much it takes on disk (rows, indexes, out-of-row values and each index)

### Query and edit

- **SQL editor**: multiple query tabs, syntax highlighting, autocompletion of tables and columns, formatting, and cancellable queries
- **Inline editing**: double-click a cell to edit it, then **Save changes** or **Discard**. Changes are saved in a single transaction
- **Production safety**: on connections tagged Production, queries that can write (and saving edits) ask first, with a stronger warning for UPDATE / DELETE without WHERE, DROP and TRUNCATE
- **Query history**: the last 100 queries you ran, by day, searchable, to copy, reopen or run again
- **Saved queries**: save a tab's SQL by name for its connection (⌘⇧S / Ctrl+Shift+S), optionally as a .sql file too; they open in linked tabs that save back to them
- **Export** any result to Excel (.xlsx), CSV (.csv) or JSON (.json)

### Make it yours

- **System, light and dark themes** with a customizable accent color (Tablok yellow by default) and interface size
- **English and Spanish**: chosen on first launch, changeable in Settings (menus, dialogs and the macOS menu bar)
- **Secure passwords**: stored in the macOS Keychain or Windows Credential Manager, or not stored at all, per connection
- **Automatic backups** of your saved connections, folders and tags

## Keyboard shortcuts

| Action                      | macOS        | Windows                  |
| --------------------------- | ------------ | ------------------------ |
| Run selection or everything | ⌘↵           | Ctrl+Enter               |
| Edit a cell                 | double-click | double-click             |
| Save edited cells           | ⌘S           | Ctrl+S                   |
| Save query                  | ⌘⇧S          | Ctrl+Shift+S             |
| Zoom in / out / reset       | ⌘= / ⌘- / ⌘0 | Ctrl+= / Ctrl+- / Ctrl+0 |
| New query tab               | ⌘T           | —                        |
| Close tab                   | ⌘W           | —                        |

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
| UI         | Tailwind 4, lucide-react, react-resizable-panels               |
| State      | zustand + TanStack Query                                       |

## Requirements

- macOS 11+ or Windows 10/11 (see [Windows](#windows) for its build prerequisites)
- Node 26 and pnpm
- Rust (stable) — see the [Tauri prerequisites](https://tauri.app/start/prerequisites/)

## Installing on macOS

There are no prebuilt downloads yet: build it from source (see [Commands](#commands)) and run `pnpm install-app:mac`, which installs it in `/Applications`.

The app isn't signed with an Apple Developer ID. If you copy it to another Mac, macOS will refuse to open it the first time: right-click the app › **Open**, or run `xattr -dr com.apple.quarantine /Applications/Tablok.app`.

## Commands

```bash
nvm use               # Node 26 (see .nvmrc)
pnpm install
pnpm tauri dev        # development
pnpm tauri build      # release build and installers for the current OS
pnpm install-app:mac  # macOS only: builds the app and installs it in /Applications
pnpm icons:mac        # macOS only: regenerates the app icon (scripts/make-icons.swift)
pnpm test             # frontend unit tests (Vitest); `cargo test` in src-tauri for the backend
pnpm lint             # Biome + Clippy
pnpm format           # Biome + rustfmt
```

`pnpm dev` starts only the frontend in the browser (port 1440) with mock data (`src/api/mock.ts`), which is handy for working on the UI without a database.

## How it works

- **Sessions**: one connection for the tree and one per tab, so a long-running query never blocks navigation. The ■ button cancels the running query (a cancel request in Postgres, an attention signal in SQL Server, an interrupt in SQLite).
- **Rows**: you see whatever the query returns; the limit belongs in the SQL (LIMIT / TOP). As a safeguard, a SELECT fetches at most 10,000 rows (via a cursor in Postgres, `SET ROWCOUNT` in SQL Server, and by stopping after 10,000 rows in SQLite). Any other statement or script runs as-is.
- **SQLite**: the file must already exist (it is never created). SQLite is blocking, so its work runs on a background thread pool; scripts run statement by statement, split by SQLite's own parser (trigger bodies included), with the rows affected by each. Connections enforce foreign keys (`PRAGMA foreign_keys = ON`); **Open read-only** opens the file with `SQLITE_OPEN_READ_ONLY` and `PRAGMA query_only`, and disables editing. Column types come from the declared type (or the values, for expressions), and BLOBs show as hex.
- **Editing**: only available when the result comes from a single table with a primary key and includes its key columns. Changes are saved in a single transaction using parameterized `UPDATE … WHERE pk = …` statements; if any UPDATE doesn't affect exactly one row, everything is rolled back.
- **History**: every query or script you run from a tab (Run, ⌘↵ / Ctrl+Enter, Re-run), successful or failed (a cancelled query counts as failed), is added to `tablok.db`, a small SQLite file next to `connections.json`. Only the SQL, its connection and database, the time and whether it succeeded are stored, never results. The queries Tablok runs by itself (the tree's metadata, a table's default query when its tab opens) aren't recorded, and running the same SQL twice in a row on the same connection and database just updates the newest entry. The last 100 entries are kept. If the file is damaged it is renamed to `tablok.db.corrupt-<timestamp>` and a new one is started.
- **Saved queries**: kept in the same `tablok.db` (name, SQL, connection and database). A tab opened from a saved query, or saved as one, is linked to it: its title is the query's name, Save updates the query and "Save as new…" creates another one. Moving the tab to another connection unlinks it. Deleting a connection deletes its saved queries; deleting a saved query leaves its tabs open, unlinked.
- **Settings** (gear icon next to "Connections", or ⌘, on macOS): language (English or Spanish), theme (System, Dark or Light), accent color and interface size, `SELECT *` or an explicit column list for table tabs, table sizes in the sidebar, and the default row limit (LIMIT / TOP).
- **Connections**: stored in `connections.json` in the app's config folder (`~/Library/Application Support/com.andres.tablok/` on macOS, `%APPDATA%\com.andres.tablok\` on Windows), without passwords. Sidebar folders and tag definitions live next to it in `library.json` (each connection refers to them by `folderId` / `tagId`). Before every change the previous version of each file is copied to `backups/` (`connections-<timestamp>.json`, `library-<timestamp>.json`; the last 50 of each are kept).

## Windows

Tablok builds and runs on Windows 10/11 (x64). Build it on Windows itself.

### Prerequisites

- **Visual Studio Build Tools** (or Visual Studio) with the **Desktop development with C++** workload (MSVC + Windows SDK)
- **WebView2**: preinstalled on Windows 11 (the installer downloads it on older systems)
- **Rust** stable via [rustup](https://rustup.rs) (the default `x86_64-pc-windows-msvc` toolchain)
- **Node 26** and **pnpm**: `corepack enable` picks up the pnpm version pinned in `package.json`

No CMake, NASM or OpenSSL is needed: on Windows both PostgreSQL and SQL Server use the system TLS (SChannel), and SQLite is compiled from source by the same MSVC toolchain.

The first `pnpm tauri build` downloads the NSIS and WiX toolsets (internet access needed). The MSI step needs the **VBScript** optional feature; if it fails with `failed to run light.exe`, enable it in Settings › System › Optional features (or build only the `.exe` installer with `pnpm tauri build --bundles nsis`).

### Build

```powershell
pnpm install
pnpm tauri build
```

Output:

- `src-tauri\target\release\bundle\nsis\Tablok_<version>_x64-setup.exe` (installer, per user, no admin rights)
- `src-tauri\target\release\bundle\msi\Tablok_<version>_x64_en-US.msi`

`pnpm tauri dev` works the same as on macOS.

### Where things live

- **Connections**: `%APPDATA%\com.andres.tablok\connections.json` and `library.json` (folders and tags), with `backups\` next to them
- **Query history and saved queries**: `%APPDATA%\com.andres.tablok\tablok.db`
- **Passwords**: Windows Credential Manager (Control Panel › Credential Manager › Windows Credentials), one generic credential per connection named `<connection id>.com.andres.tablok`
- **Shortcuts**: Ctrl instead of ⌘ (Ctrl+Enter runs, Ctrl+S saves, Ctrl+Shift+S saves the query, Ctrl+= / Ctrl+- / Ctrl+0 zoom).

### SmartScreen

The installers aren't code-signed, so Windows SmartScreen shows "Windows protected your PC" the first time. Choose **More info › Run anyway**. Signing needs a code-signing certificate configured in `bundle.windows` (`src-tauri/tauri.windows.conf.json`).

### Platform config

`src-tauri/tauri.conf.json` holds the shared settings; `tauri.macos.conf.json` (overlay title bar, `.app` bundle) and `tauri.windows.conf.json` (native title bar, NSIS + MSI installers) are merged on top of it by Tauri for each platform.

## Project structure

```
src/                      React frontend
  api/                    Tauri commands, TanStack Query hooks, browser mock data
  stores/                 zustand stores (workspace tabs, folders and tags, settings, toasts)
  lib/                    pure logic (SQL helpers, cell editing, colors, platform, folders and tags)
  components/             UI by feature: sidebar, query, dialogs, shell, ui
src-tauri/src/            Rust backend
  commands.rs             Tauri commands
  db.rs, db/              sessions, Postgres, SQL Server and SQLite drivers
  config.rs               saved connections, backups, password store
  library.rs              sidebar folders and connection tags
  appdb.rs                tablok.db (SQLite): schema versions, query history
  saved_queries.rs        saved queries in tablok.db
  sql.rs, export.rs       statement splitting, Excel / CSV / JSON export
```

## License

[MIT](LICENSE)

## Trademarks

PostgreSQL, Postgres and the Slonik Logo are trademarks or registered trademarks of the PostgreSQL Community
Association of Canada. Microsoft and SQL Server are trademarks of the Microsoft group of companies. These names, and
SQLite, are used only to identify the databases Tablok connects to; Tablok is not affiliated with or endorsed by their
owners or the SQLite project.
