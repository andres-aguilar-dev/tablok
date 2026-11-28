# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.6.1] - 2026-11-28

### Changed

- The schema diagram is painted on a canvas: only what's in view, with as much detail as the zoom shows, so
  moving and zooming stay smooth on big schemas (a frame costs well under a millisecond with 150 tables)
- A dropped table's lines are routed in a worker: dropping a table with many keys no longer freezes the app

### Fixed

- Undo / redo in the diagram: its history was cleared after every change, so ⌘Z had nothing to undo

## [0.6.0] - 2026-11-28

### Added

- Schema diagram (right-click a schema, or a SQLite database, › View diagram): every table with its columns, primary
  and foreign keys, grouped in zones of related tables on a roughly square grid, without overlaps, on an endless
  canvas (drag or scroll to move, pinch or ⌘/Ctrl + scroll to zoom). Each foreign key is a line with horizontal and
  vertical segments only, from its column's row to the referenced column's, routed around the tables
- Diagram editing: drag tables to rearrange them (their lines are routed again around the other tables), color a
  table's header or open a query on it from its ⋯ menu, and click a header to highlight its relations in the accent
  color. Every change can be undone (⌘Z / Ctrl+Z) and redone (⌘⇧Z / Ctrl+Y), and is saved: one diagram per schema,
  the one View diagram opens. Reset diagram (with a confirmation) goes back to the automatic layout
- Export a diagram as SVG
- A diagram button on each schema in the tree (and on SQLite databases), besides the right-click menu

## [0.5.0] - 2026-11-27

### Added

- Postgres SSL modes Verify CA (validates the server certificate) and Verify full (also its host name), with an
  optional CA certificate file (PEM, like libpq's `sslrootcert`) for servers signed by a private CA such as RDS or
  Azure

### Changed

- New connections start with SSL "Require" in Postgres (instead of "Prefer", which fell back to plaintext) and
  without "Trust server certificate" in SQL Server. Saved connections keep their settings
- TLS connection errors say what to change: Disable for a local server without TLS, a CA file or Trust server
  certificate for self-signed certificates
- npm dependencies are pinned to exact versions

## [0.4.8] - 2026-11-27

### Security

- SQL Server: saving an edit to a column of an alias type with a crafted name could run SQL with the editor's
  privileges. Edited values are now cast to the alias's system base type
- Postgres: sessions turn on `standard_conforming_strings`, so a backslash in a cell value can't break the
  literals of filters and foreign key lookups on databases that have it off
- CSV export: values and column names starting with `=`, `+`, `-`, `@`, a tab or a carriage return get a leading
  `'` so spreadsheets don't run them as formulas (plain numbers like `-12.5` are left alone)

## [0.4.7] - 2026-11-27

### Added

- Storage tab in table tabs: how much the table takes on disk (total, rows, indexes, out-of-row values such as TOAST
  or LOB pages), its row count and each index's size
- Each table's size next to its name in the sidebar, like `15 MB` or `1.2 GB` (Settings › Table sizes in the
  sidebar, on by default). Nothing is shown when the server doesn't tell (for example without VIEW DATABASE STATE on
  SQL Server)

### Changed

- The DDL has its own tab instead of being at the bottom of Structure

## [0.4.6] - 2026-11-27

### Fixed

- A table tab reopened from the last launch ran the SQL in its editor by itself, even a DELETE or UPDATE typed
  there: now only queries that just read load on their own
- The Production confirmation missed writes in SQL Server batches without semicolons (`SELECT 1` then
  `DELETE FROM t`), after `BEGIN TRAN` / `USE` / `SET`, in bracketed procedure calls and in Postgres `E'…'` strings
- Filters: "contains" on enum, inet or array columns, IN on json and = on money failed in Postgres; SQL Server dates
  depended on the login's date format; datetimeoffset values and empty strings from a cell couldn't be filtered;
  filter rows mixed up after a restart; sorting a json column broke the tab's query
- Columns named like a T-SQL reserved word (Percent, Schema, Function…) broke SQL Server queries
- The SQLite DDL had invalid defaults (`datetime('now')`), invented constraint names and lost UNIQUE constraints
- Clicking another foreign key while one was loading could leave the panel loading forever
- The read-only reason didn't follow a language change, and the date picker didn't close with Escape

## [0.4.5] - 2026-11-27

### Added

- "Open in new query" in the foreign key panel: runs the lookup (`SELECT * … WHERE key = value`) in a new tab

### Changed

- The foreign key panel's header reads "FK → table", and its Column / Value headings are bold in the accent color

### Fixed

- The rows of the foreign key panel showed through above its headings while scrolling

## [0.4.4] - 2026-11-27

### Added

- Click a foreign key cell to see the row it points to: a small panel next to the cell (to its right, or to its
  left when there's no room) with the referenced row as Column / Value. Foreign key values show in the accent color
- Right-click a column header in a table tab to sort by it or remove it from the query (filters and sort are
  kept); a "N columns removed" button in the toolbar puts them back

### Changed

- Editing a cell takes a double click (a single click on a foreign key opens its row)

### Fixed

- A right click outside the app's menus showed the webview's own menu (Reload…)
- Columns or tables named like a reserved word (for, window, current_user, commit…) broke or changed generated
  queries: every Postgres, SQL Server and SQLite reserved word is now quoted
- After a filtered query failed, the filter bar disappeared until the table was reopened

## [0.4.3] - 2026-11-27

### Added

- DDL in the Structure view: the table's CREATE TABLE (columns, keys, foreign keys, indexes and Postgres comments)
  rebuilt in each engine's syntax, with a Copy button
- The tabs of the last launch come back (their SQL, filters and sort, not results or unsaved edits), except those of
  deleted connections; a table tab loads its rows when it's shown

### Fixed

- Saved settings (language, theme, accent, zoom…) were lost on every launch since 0.4.0

## [0.4.2] - 2026-11-27

### Added

- Date, timestamp and time columns get a calendar / clock picker in the filter bar (with hours, minutes and seconds
  for timestamps, only the clock for times); the value can still be typed
- Filter values are checked against their column before running (numbers, true / false, UUIDs, dates and times),
  with a message under the field; a database error on a filtered run shows in the bar
- Click a column header in a table tab to sort by it (ascending, descending, default), keeping the key as a
  tie-breaker
- "Filter by" / "Exclude" a value from a cell's menu

### Fixed

- json columns can be compared with = / ≠ in Postgres (as text)

## [0.4.1] - 2026-11-27

### Added

- Filter bar in table tabs: column / operator / value rows (=, ≠, >, ≥, <, ≤, contains, starts / ends with, is one
  of, is NULL…) joined with AND. Apply rewrites the tab's query with a WHERE and runs it on the server (keeping the
  ORDER BY and row limit); Clear goes back to the default query. Values are always quoted except numbers in number
  columns

### Changed

- Simpler query toolbar: Run without its menu, labeled Format (only shown when it would change the SQL) and Save
  query buttons, and no Restore default query button (Clear in the filter bar does it)
- Tags show as a tinted badge with their name, without the colored dot, everywhere

### Fixed

- Menus (like the tab's connection picker) went past the window edge: they're now kept inside it

## [0.4.0] - 2026-11-27

### Added

- Spanish UI: the language is chosen on first launch (English by default) and can be changed in Settings. Menus,
  dialogs, messages, dates and the macOS menu bar follow it; database and backend errors stay as they come
- Production safety: on connections tagged Production, queries that can write (and saving grid edits) ask first,
  with a stronger warning for UPDATE / DELETE without WHERE, DROP and TRUNCATE
- View › Actual Size / Zoom In / Zoom Out in the macOS menu; Settings shows each zoom shortcut under its button and
  presses it when the shortcut is used

### Changed

- The built-in tags (Production, Testing, Local) can no longer be renamed, recolored or deleted, and show in the UI
  language; your own tags work as before. Built-in tags changed by older versions come back as they ship
- "Save password" in the connection dialog is a selectable card; unchecked, the password is asked when connecting

## [0.3.3] - 2026-11-27

### Fixed

- ⌘W closed the whole app on macOS: it now closes the active tab, the window's close button only hides the window
  (the Dock icon brings it back), and only ⌘Q quits. File › New Query (⌘T) added to the menu
- Postgres connection errors include their cause (e.g. "Connection refused") instead of only "error connecting to
  server"

## [0.3.2] - 2026-11-27

### Added

- Saved queries per connection (⌘⇧S / Ctrl+Shift+S, or the Save query button), optionally also written to a .sql
  file. They're listed under their connection in the tree and open in linked tabs that save back to them, with
  "Save as new…", run, copy, rename, export as .sql and delete. Deleting a connection deletes its saved queries

### Fixed

- Relative times in the History tab ("just now") stayed put until the next query; they now keep up

## [0.3.1] - 2026-11-27

### Added

- Query history: a History tab in the sidebar with the last 100 queries run from tabs (successful or failed), grouped
  by day and searchable, to copy, reopen or run again. Stored in `tablok.db` (SQLite) next to `connections.json`,
  without results

### Fixed

- Icon buttons meant to be smaller (tree row actions, the zoom buttons in Settings) now are
- The sidebar tabs fit next to the header buttons

## [0.3.0] - 2026-11-27

### Added

- SQLite support: open a local database file (.sqlite, .sqlite3, .db…), optionally read-only, browse its tables and
  views, view their structure, run queries and scripts (cancellable, capped at 10,000 rows) and edit tables with a
  primary key. SQLite is bundled into the app (`rusqlite`), so nothing needs to be installed

## [0.2.3] - 2026-11-26

### Changed

- Refreshed sidebar header (tooltips, "Collapse all" only when something is expanded), a "New query" button in the
  tab bar and a new welcome screen with the full Tablok logo
- Official PostgreSQL logo for PostgreSQL connections
- Trademarks notice in the README

## [0.2.2] - 2026-11-26

### Added

- Export of results to CSV (.csv, RFC 4180 with a UTF-8 BOM) and JSON (.json), next to Excel
- Connection tags (Production, Testing, Local and custom ones, each with an editable name and color), shown in the
  tree, on tabs and in the query toolbar
- Sidebar folders with a name and color, drag and drop (or "Move to folder…") to organize and reorder connections
- Automatic backups of `library.json` (folders and tags) before every change
- Social preview image for GitHub

## [0.2.1] - 2026-11-26

### Added

- System theme, which follows the OS light / dark appearance (the new default)
- Tablok yellow accent color (the new default)
- Interface size controls in Settings

### Changed

- More compact Settings dialog
- Tablok wordmark in the README

### Removed

- Touch ID / Windows Hello unlock: saved passwords are read from the Keychain / Credential Manager as before

## [0.2.0] - 2026-11-26

### Added

- Windows 10/11 support: passwords in Windows Credential Manager, native TLS (SChannel), Ctrl shortcuts and
  NSIS / MSI installers
- Touch ID / Windows Hello to open connections with a saved password
- Settings… in the macOS app menu (⌘,)

### Changed

- Updated dependencies
- F5 / Ctrl+R / ⌘R no longer reload the window (and lose the open tabs)

### Security

- Strict Content Security Policy for the webview

## [0.1.1] - 2026-11-26

### Added

- Light theme and a customizable accent color
- Automatic backup of `connections.json` before every change

### Changed

- Shorter title bar, and the pointer cursor on everything clickable

## [0.1.0] - 2026-11-26

First version: a PostgreSQL and SQL Server viewer for macOS.

### Added

- PostgreSQL and SQL Server support with TLS options
- Connection tree (databases, schemas, tables and views) with search
- Table tabs with a default query, inline cell editing saved in a single transaction, and a Structure view
  (columns, indexes and foreign keys)
- SQL editor with multiple tabs, autocompletion, formatting and cancellable queries; SELECTs are capped at 10,000 rows
- Export of results to Excel (.xlsx)
- Passwords stored in the macOS Keychain
- Unit tests (Vitest and Rust), Biome, rustfmt and Clippy, and a CI workflow

### Fixed

- Password prompts for several connections at once no longer leave a query hanging
- Backslash escapes in PostgreSQL `E'...'` strings when splitting statements
- An unreadable `connections.json` is backed up instead of being overwritten

[0.6.1]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.6.1
[0.6.0]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.6.0
[0.5.0]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.5.0
[0.4.8]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.8
[0.4.7]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.7
[0.4.6]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.6
[0.4.5]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.5
[0.4.4]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.4
[0.4.3]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.3
[0.4.2]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.2
[0.4.1]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.1
[0.4.0]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.4.0
[0.3.3]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.3.3
[0.3.2]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.3.2
[0.3.1]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.3.1
[0.3.0]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.3.0
[0.2.3]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.2.3
[0.2.2]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.2.2
[0.2.1]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.2.1
[0.2.0]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.2.0
[0.1.1]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.1.1
[0.1.0]: https://github.com/andres-aguilar-dev/tablok/releases/tag/v0.1.0
