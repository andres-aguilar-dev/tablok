<p align="center"><img src="assets/logo-wordmark.webp" width="420" alt="Tablok" /></p>

# Tablok

[![CI](https://github.com/andres-aguilar-dev/tablok/actions/workflows/ci.yml/badge.svg)](https://github.com/andres-aguilar-dev/tablok/actions/workflows/ci.yml)

A fast, lightweight PostgreSQL and SQL Server database viewer for macOS and Windows. Think DBeaver, stripped down to the essentials.

## Features

- **Connection tree**: connections → databases → schemas → tables and views, with search
- **Table tabs**: click a table to open it with its default query on top and the data below
- **Inline editing**: double-click a cell to edit it, then **Save changes** or **Discard**. Changes are saved in a single transaction
- **Structure view**: columns, indexes, and foreign keys
- **SQL editor**: multiple query tabs, syntax highlighting, autocompletion of tables and columns, formatting, and cancellable queries
- **Excel export** of any result
- **System, light and dark themes** with a customizable accent color (Tablok yellow by default)
- **Secure passwords**: stored in the macOS Keychain or Windows Credential Manager, unlocked with Touch ID or Windows Hello
- **Automatic backups** of your saved connections

## Keyboard shortcuts

| Action                      | macOS        | Windows                  |
| --------------------------- | ------------ | ------------------------ |
| Run selection or everything | ⌘↵           | Ctrl+Enter               |
| Save edited cells           | ⌘S           | Ctrl+S                   |
| Zoom in / out / reset       | ⌘= / ⌘- / ⌘0 | Ctrl+= / Ctrl+- / Ctrl+0 |

## Tech stack

| Area       | Technology                                                      |
| ---------- | --------------------------------------------------------------- |
| App        | Tauri 2 (Rust) + React 19 + TypeScript + Vite                   |
| PostgreSQL | `tokio-postgres` + `postgres-native-tls`                        |
| SQL Server | `tiberius` (rustls on macOS, native TLS / SChannel on Windows)  |
| Passwords  | macOS Keychain / Windows Credential Manager (`keyring-core`)    |
| Unlock     | Touch ID (`tauri-plugin-biometric`) / Windows Hello (`windows`) |
| SQL editor | CodeMirror 6 (`@uiw/react-codemirror`, `@codemirror/lang-sql`)  |
| Data grid  | Glide Data Grid                                                 |
| UI         | Tailwind 4, lucide-react, react-resizable-panels                |
| State      | zustand + TanStack Query                                        |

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

- **Sessions**: one connection for the tree and one per tab, so a long-running query never blocks navigation. The ■ button cancels the running query (a cancel request in Postgres, an attention signal in SQL Server).
- **Rows**: you see whatever the query returns; the limit belongs in the SQL (LIMIT / TOP). As a safeguard, a SELECT fetches at most 10,000 rows (via a cursor in Postgres and `SET ROWCOUNT` in SQL Server). Any other statement or script runs as-is.
- **Editing**: only available when the result comes from a single table with a primary key and includes its key columns. Changes are saved in a single transaction using parameterized `UPDATE … WHERE pk = …` statements; if any UPDATE doesn't affect exactly one row, everything is rolled back.
- **Touch ID / Windows Hello**: opening a connection whose password is saved asks for Touch ID (or your Mac password) on macOS, or Windows Hello (face, fingerprint or PIN) on Windows, once; disconnecting locks it again. Can be turned off in Settings.
- **Settings** (gear icon next to "Connections", or ⌘, on macOS): theme (System, Dark or Light) and accent color, `SELECT *` or an explicit column list for table tabs, the default row limit (LIMIT / TOP), and the Touch ID / Windows Hello requirement.
- **Connections**: stored in `connections.json` in the app's config folder (`~/Library/Application Support/com.andres.tablok/` on macOS, `%APPDATA%\com.andres.tablok\` on Windows), without passwords. Before every change the previous version is copied to `backups/` next to it (the last 50 are kept).

## Windows

Tablok builds and runs on Windows 10/11 (x64). Build it on Windows itself.

### Prerequisites

- **Visual Studio Build Tools** (or Visual Studio) with the **Desktop development with C++** workload (MSVC + Windows SDK)
- **WebView2**: preinstalled on Windows 11 (the installer downloads it on older systems)
- **Rust** stable via [rustup](https://rustup.rs) (the default `x86_64-pc-windows-msvc` toolchain)
- **Node 26** and **pnpm**: `corepack enable` picks up the pnpm version pinned in `package.json`

No CMake, NASM or OpenSSL is needed: on Windows both PostgreSQL and SQL Server use the system TLS (SChannel).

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

- **Connections**: `%APPDATA%\com.andres.tablok\connections.json` (and `backups\` next to it)
- **Passwords**: Windows Credential Manager (Control Panel › Credential Manager › Windows Credentials), one generic credential per connection named `<connection id>.com.andres.tablok`
- **Windows Hello**: with "Require Windows Hello to connect" on (Settings), opening a connection with a saved password asks for Windows Hello once. If Windows Hello isn't set up on the PC (Settings › Accounts › Sign-in options), the option is unavailable and saved passwords are used without asking, like a Mac without a password.
- **Shortcuts**: Ctrl instead of ⌘ (Ctrl+Enter runs, Ctrl+S saves, Ctrl+= / Ctrl+- / Ctrl+0 zoom).

### SmartScreen

The installers aren't code-signed, so Windows SmartScreen shows "Windows protected your PC" the first time. Choose **More info › Run anyway**. Signing needs a code-signing certificate configured in `bundle.windows` (`src-tauri/tauri.windows.conf.json`).

### Platform config

`src-tauri/tauri.conf.json` holds the shared settings; `tauri.macos.conf.json` (overlay title bar, `.app` bundle) and `tauri.windows.conf.json` (native title bar, NSIS + MSI installers) are merged on top of it by Tauri for each platform.

## Project structure

```
src/                      React frontend
  api/                    Tauri commands, TanStack Query hooks, browser mock data
  stores/                 zustand stores (workspace tabs, settings, toasts)
  lib/                    pure logic (SQL helpers, cell editing, colors, platform)
  components/             UI by feature: sidebar, query, dialogs, shell, ui
src-tauri/src/            Rust backend
  commands.rs             Tauri commands
  db.rs, db/              sessions, Postgres and SQL Server drivers
  config.rs               saved connections, backups, password store
  unlock.rs               Touch ID / Windows Hello gate
  sql.rs, export.rs       statement splitting, Excel export
```

## License

[MIT](LICENSE)
