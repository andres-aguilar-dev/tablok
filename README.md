<p align="center"><img src="assets/logo-wordmark.webp" width="380" alt="Tablok" /></p>

<p align="center">
  <strong>A fast, lightweight client for PostgreSQL, SQL Server and SQLite.</strong><br />
  macOS and Windows · English and Spanish
</p>

<p align="center">
  <a href="https://github.com/andres-aguilar-dev/tablok/actions/workflows/ci.yml"><img src="https://github.com/andres-aguilar-dev/tablok/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/andres-aguilar-dev/tablok/releases/latest"><img src="https://img.shields.io/github/v/release/andres-aguilar-dev/tablok?label=release" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tablok-dark.webp" />
    <img src="docs/screenshots/tablok-light.webp" width="880" alt="Tablok: a table tab with the filter bar, table sizes in the sidebar and a foreign key's row" />
  </picture>
</p>

## Intro

Tablok lets you browse, filter and edit your tables without writing SQL, and gives you a proper SQL editor when you do. Think DBeaver, stripped down to the essentials: built with Tauri and Rust, it opens instantly and stays small.

## Features

- 🐘 **PostgreSQL, SQL Server and SQLite**: servers or local `.sqlite` / `.db` files
- 🔎 **Filters without SQL**: column, operator and value, with date and time pickers
- 🔗 **Follow foreign keys**: click a value to see the row it points to
- ↕️ **Sort and pick columns** right from the grid headers
- ✏️ **Inline editing**, saved in a single transaction
- 🛡️ **Production safety**: anything that writes on a Production connection asks first
- 🧱 **Structure, DDL and storage** of every table, with sizes in the sidebar
- ⌨️ **SQL editor** with autocompletion, history and saved queries
- 📤 **Export** results to Excel, CSV or JSON
- 🎨 **Light and dark themes** with your accent color
- 🔐 **Passwords in the Keychain / Credential Manager**, or not stored at all

## Quickstart

There are no prebuilt downloads: build it from source. You need **Node 26**, **pnpm 10** and **Rust** stable, plus the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
git clone https://github.com/andres-aguilar-dev/tablok.git && cd tablok
corepack enable && pnpm install
pnpm tauri dev          # run it
pnpm install-app:mac    # macOS: build it and install it in /Applications
pnpm tauri build        # installers for the current OS
```

## Docs

- [Building](docs/building.md): requirements, commands, macOS and Windows builds
- [How it works](docs/how-it-works.md): sessions, editing, filters, production safety, where your data lives
- [Keyboard shortcuts](docs/shortcuts.md)
- [Architecture](docs/architecture.md): tech stack and project structure
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE). PostgreSQL, SQL Server and SQLite are trademarks of their owners; see [trademarks](docs/trademarks.md).
