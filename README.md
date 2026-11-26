# Tablok

Visor de bases de datos PostgreSQL y SQL Server para macOS, al estilo DBeaver pero solo con lo esencial:

- Árbol de conexiones → bases de datos → esquemas → tablas y vistas
- Clic en una tabla: pestaña con la consulta por defecto arriba y los datos abajo
- Doble clic en una celda para editarla; **Guardar cambios** (⌘S) o **Descartar**
- Vista **Estructura**: columnas, índices y llaves foráneas
- Varias pestañas y consultas libres (⌘↵ ejecuta la selección o todo)
- Configuración (tuerca en "Conexiones"): `SELECT *` o lista de columnas y filas por defecto (LIMIT / TOP)

## Stack

| Parte | Tecnología |
|---|---|
| App | Tauri 2 (Rust) + React 19 + TypeScript + Vite |
| PostgreSQL | `tokio-postgres` + `postgres-native-tls` |
| SQL Server | `tiberius` (rustls) |
| Contraseñas | Llavero de macOS (`keyring-core` + `apple-native-keyring-store`) |
| Editor SQL | CodeMirror 6 (`@uiw/react-codemirror`, `@codemirror/lang-sql`) |
| Grilla | Glide Data Grid |
| UI | Tailwind 4, lucide-react, react-resizable-panels |
| Estado | zustand + TanStack Query |

## Comandos

```bash
nvm use            # usa el alias "simi" (.nvmrc)
pnpm install
pnpm tauri dev     # desarrollo
pnpm install-app   # compila y deja la app en /Applications
pnpm icons         # regenera el ícono (scripts/make-icons.swift)
```

`pnpm dev` solo levanta el frontend en el navegador (puerto 1440) con datos de prueba (`src/lib/mock.ts`), útil para trabajar la interfaz sin base de datos.

## Cómo funciona

- **Sesiones**: una conexión para el árbol y otra por pestaña, así una consulta larga no bloquea la navegación. El botón ■ cancela la consulta (cancel request en Postgres, attention en SQL Server).
- **Filas**: se muestra lo que devuelve la consulta; el límite va en el SQL (LIMIT / TOP). Como protección, un SELECT trae como máximo 10.000 filas (cursor en Postgres, `SET ROWCOUNT` en SQL Server). Cualquier otra sentencia o script se ejecuta tal cual.
- **Edición**: solo si el resultado viene de una sola tabla con clave primaria y trae sus columnas clave. Se guarda en una transacción con `UPDATE … WHERE pk = …` parametrizado; si un UPDATE no afecta exactamente una fila, se revierte todo.
- **Conexiones**: se guardan en `~/Library/Application Support/com.andres.tablok/connections.json`, sin contraseñas.
