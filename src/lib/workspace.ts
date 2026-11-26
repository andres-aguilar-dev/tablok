import { create } from "zustand";

import { api, errorMessage, type Cell, type ConnectionConfig, type ObjectKind, type QueryResult, type RowChange } from "./api";
import { confirmDialog, toast } from "./feedback";
import { fetchDetails, queryClient, withPassword } from "./queries";
import { tableQuery } from "./sql";

export type TabTable = { schema: string; name: string; kind: ObjectKind };

/** Ediciones pendientes: fila → columna → nuevo valor (`null` es NULL) */
export type Edits = Record<number, Record<number, Cell>>;

export type LogEntry = { at: number; kind: "info" | "error"; text: string };

export type Tab = {
  id: string;
  title: string;
  connectionId: string;
  database: string;
  /** Pestañas abiertas desde el árbol: muestran Datos / Estructura */
  table?: TabTable;
  view: "data" | "structure";
  sql: string;
  status: "idle" | "running" | "done" | "error";
  saving: boolean;
  result?: QueryResult;
  /** SQL de la última ejecución (se reutiliza al recargar aunque el editor cambie) */
  executedSql?: string;
  edits: Edits;
  panel: "results" | "messages";
  log: LogEntry[];
};

/** Tope de filas que trae el backend por consulta (MAX_ROWS en db/mod.rs) */
export const MAX_ROWS = 10_000;

type Workspace = {
  connections: ConnectionConfig[];
  /** Conexión/base sobre la que se abre una consulta nueva (la última usada en el árbol) */
  focus: { connectionId: string; database: string } | null;
  tabs: Tab[];
  activeTabId: string | null;

  loadConnections: () => Promise<void>;
  setFocus: (connectionId: string, database: string) => void;
  browseTable: (connectionId: string, database: string, table: TabTable, view?: Tab["view"]) => void;
  newQueryTab: (connectionId: string, database: string) => void;
  closeTab: (id: string) => Promise<void>;
  closeConnectionTabs: (connectionId: string) => void;
  setActive: (id: string) => void;
  updateTab: (id: string, patch: Partial<Tab>) => void;
  run: (id: string, options?: { sql?: string }) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  setEdit: (id: string, row: number, col: number, value: Cell | undefined) => void;
  discard: (id: string) => void;
  save: (id: string, target: { schema: string; table: string }, changes: RowChange[]) => Promise<void>;
};

export function editCount(tab: Tab): number {
  return Object.values(tab.edits).reduce((total, row) => total + Object.keys(row).length, 0);
}

function log(tab: Tab, kind: LogEntry["kind"], text: string): LogEntry[] {
  return [...tab.log.slice(-199), { at: Date.now(), kind, text }];
}

let nextTab = 1;

export const useWorkspace = create<Workspace>((set, get) => {
  const tab = (id: string) => get().tabs.find((t) => t.id === id);
  const update = (id: string, patch: Partial<Tab> | ((tab: Tab) => Partial<Tab>)) =>
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === id ? { ...t, ...(typeof patch === "function" ? patch(t) : patch) } : t)),
    }));

  const createTab = (fields: Pick<Tab, "title" | "connectionId" | "database" | "sql"> & Partial<Tab>): Tab => ({
    id: `tab-${Date.now()}-${nextTab++}`,
    view: "data",
    status: "idle",
    saving: false,
    edits: {},
    panel: "results",
    log: [],
    ...fields,
  });

  return {
    connections: [],
    focus: null,
    tabs: [],
    activeTabId: null,

    loadConnections: async () => {
      const connections = await api.listConnections();
      set({ connections });
    },

    setFocus: (connectionId, database) => set({ focus: { connectionId, database } }),

    browseTable: (connectionId, database, table, view = "data") => {
      const existing = get().tabs.find(
        (t) =>
          t.connectionId === connectionId &&
          t.database === database &&
          t.table?.schema === table.schema &&
          t.table?.name === table.name,
      );
      if (existing) {
        set({ activeTabId: existing.id });
        update(existing.id, { view });
        if (view === "data" && existing.status === "idle") void get().run(existing.id);
        return;
      }

      const engine = get().connections.find((c) => c.id === connectionId)?.engine ?? "postgres";
      const created = createTab({
        title: table.name,
        connectionId,
        database,
        table,
        view,
        sql: tableQuery(engine, table.schema, table.name),
      });
      set((state) => ({ tabs: [...state.tabs, created], activeTabId: created.id, focus: { connectionId, database } }));

      // Con la PK a mano la consulta por defecto sale ordenada (paginación estable)
      void (async () => {
        try {
          const details = await fetchDetails(connectionId, database, table.schema, table.name);
          update(created.id, { sql: tableQuery(engine, table.schema, table.name, details) });
        } catch {
          // Sin detalles igual se puede consultar
        }
        if (view === "data") await get().run(created.id);
      })();
    },

    newQueryTab: (connectionId, database) => {
      const count = get().tabs.filter((t) => !t.table).length + 1;
      const created = createTab({ title: `Consulta ${count}`, connectionId, database, sql: "" });
      set((state) => ({ tabs: [...state.tabs, created], activeTabId: created.id }));
    },

    closeTab: async (id) => {
      const current = tab(id);
      if (!current) return;
      if (editCount(current) > 0) {
        const ok = await confirmDialog({
          title: "Cambios sin guardar",
          message: `«${current.title}» tiene ${editCount(current)} cambio(s) sin guardar. ¿Cerrar igual?`,
          confirmLabel: "Cerrar sin guardar",
          danger: true,
        });
        if (!ok) return;
      }
      if (current.status === "running") void api.cancelQuery(id).catch(() => {});
      void api.closeTab(id).catch(() => {});
      set((state) => {
        const index = state.tabs.findIndex((t) => t.id === id);
        const tabs = state.tabs.filter((t) => t.id !== id);
        const activeTabId =
          state.activeTabId === id ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null) : state.activeTabId;
        return { tabs, activeTabId };
      });
    },

    closeConnectionTabs: (connectionId) => {
      set((state) => {
        const tabs = state.tabs.filter((t) => t.connectionId !== connectionId);
        const activeTabId = tabs.some((t) => t.id === state.activeTabId) ? state.activeTabId : (tabs[0]?.id ?? null);
        return { tabs, activeTabId };
      });
    },

    setActive: (id) => set({ activeTabId: id }),

    updateTab: (id, patch) => update(id, patch),

    run: async (id, options = {}) => {
      const current = tab(id);
      if (!current || current.status === "running") return;
      const sql = options.sql ?? current.sql;
      if (!sql.trim()) return;

      update(id, { status: "running" });
      try {
        const result = await withPassword(current.connectionId, () =>
          api.runQuery({ tabId: id, connectionId: current.connectionId, database: current.database, sql }),
        );
        const seconds = (result.elapsedMs / 1000).toFixed(3);
        const summary =
          result.kind === "rows"
            ? `${result.rows.length} fila(s) en ${seconds} s${result.hasMore ? ` (se cortó en ${MAX_ROWS.toLocaleString("es")})` : ""}`
            : `Ejecutado en ${seconds} s${result.rowsAffected !== null ? ` · ${result.rowsAffected} fila(s) afectada(s)` : ""}`;
        update(id, (t) => ({
          status: "done",
          result,
          executedSql: sql,
          edits: {},
          panel: result.kind === "command" ? "messages" : "results",
          log: [...t.log, ...[...result.messages, summary].map((text) => ({ at: Date.now(), kind: "info" as const, text }))].slice(-200),
        }));

        // Puede haber creado o borrado objetos
        if (result.kind === "command") {
          void queryClient.invalidateQueries({ queryKey: ["objects", current.connectionId, current.database] });
        }
      } catch (error) {
        const message = errorMessage(error);
        update(id, (t) => ({ status: "error", panel: "messages", log: log(t, "error", message) }));
      }
    },

    cancel: async (id) => {
      try {
        await api.cancelQuery(id);
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    },

    setEdit: (id, row, col, value) =>
      update(id, (t) => {
        const rowEdits = { ...(t.edits[row] ?? {}) };
        if (value === undefined) delete rowEdits[col];
        else rowEdits[col] = value;
        const edits = { ...t.edits };
        if (Object.keys(rowEdits).length) edits[row] = rowEdits;
        else delete edits[row];
        return { edits };
      }),

    discard: (id) => update(id, { edits: {} }),

    save: async (id, target, changes) => {
      const current = tab(id);
      if (!current || !changes.length) return;
      update(id, { saving: true });
      try {
        const count = await withPassword(current.connectionId, () =>
          api.applyChanges({
            tabId: id,
            connectionId: current.connectionId,
            database: current.database,
            schema: target.schema,
            table: target.table,
            changes,
          }),
        );
        toast(`${count} fila(s) actualizada(s)`, "success");
        update(id, (t) => ({ saving: false, log: log(t, "info", `Guardado: ${count} fila(s) actualizada(s) en ${target.table}`) }));
        await get().run(id, { sql: current.executedSql });
      } catch (error) {
        const message = errorMessage(error);
        toast("No se pudieron guardar los cambios", "error");
        update(id, (t) => ({ saving: false, panel: "messages", log: log(t, "error", message) }));
      }
    },
  };
});
