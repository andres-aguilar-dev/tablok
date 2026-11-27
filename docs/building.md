# Building Tablok

There are no prebuilt downloads: Tablok is built from source on the system it runs on.

## Requirements

| Tool | Version                          | Notes                                                                                  |
| ---- | -------------------------------- | -------------------------------------------------------------------------------------- |
| Node | **26**                           | pinned in `.nvmrc` (`nvm use`)                                                         |
| pnpm | **10** (10.18.2)                 | pinned in `package.json`; `corepack enable` installs that exact version                |
| Rust | stable                           | via [rustup](https://rustup.rs)                                                        |
| OS   | macOS 11+ or Windows 10/11 (x64) | plus the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system |

On macOS that means the Xcode Command Line Tools (`xcode-select --install`). On Windows, see [below](#windows).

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

`pnpm dev` starts only the frontend in the browser (http://localhost:1440) with mock data (`src/api/mock.ts`), which is handy for working on the UI without a database.

## Installing on macOS

There are no prebuilt downloads yet: build it from source (see [Commands](#commands)) and run `pnpm install-app:mac`, which installs it in `/Applications`.

The app isn't signed with an Apple Developer ID. If you copy it to another Mac, macOS will refuse to open it the first time: right-click the app › **Open**, or run `xattr -dr com.apple.quarantine /Applications/Tablok.app`.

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
