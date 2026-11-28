import { create } from "zustand";

import {
  api,
  type Cell,
  type ConnectionConfig,
  errorMessage,
  type ObjectKind,
  type QueryResult,
  type RowChange,
  type SavedQuery,
} from "../api/api";
import { fetchDetails, invalidateHistory, queryClient, withPassword } from "../api/queries";
// `translate`, not `t`: tabs are `t` all over this store
import { currentLocale, t as translate } from "../i18n";
import type { Edits } from "../lib/editing";
import type { TableFilter } from "../lib/filters";
import { PRODUCTION_TAG_ID } from "../lib/library";
import { writeRisk } from "../lib/safety";
import { restoredTabs, SESSION_KEY, sessionOf } from "../lib/session";
import type { TableSort } from "../lib/sql";
import { confirmDialog, toast } from "./feedback";
import { defaultTableQuery } from "./settings";

export type TabTable = { schema: string; name: string; kind: ObjectKind };

/** What a table tab shows: its rows, structure, DDL or storage */
export type TabView = "data" | "structure" | "ddl" | "storage";

/** The views a table tab offers: DDL only for tables, storage for tables and materialized views */
export function tableViews(kind: ObjectKind): TabView[] {
  if (kind === "table") return ["data", "structure", "ddl", "storage"];
  if (kind === "materialized_view") return ["data", "structure", "storage"];
  return ["data", "structure"];
}

export type LogEntry = { at: number; kind: "info" | "error"; text: string };

export type Tab = {
  id: string;
  title: string;
  connectionId: string;
  database: string;
  /** Tabs opened from the tree: show Data / Structure */
  table?: TabTable;
  /** Diagram tabs: the schema whose tables they draw (they have no SQL) */
  diagram?: { schema: string };
  view: TabView;
  sql: string;
  status: "idle" | "running" | "done" | "error";
  saving: boolean;
  result?: QueryResult;
  /** SQL of the last run (reused on reload even if the editor changed) */
  executedSql?: string;
  edits: Edits;
  panel: "results" | "messages";
  log: LogEntry[];
  /** Saved query the tab is linked to (opened from it or saved as it): Save updates it */
  savedQueryId?: string;
  /** SQL of the linked saved query, to show when the tab's SQL differs */
  savedSql?: string;
  /** Table tabs: rows of the filter bar, and whether it's shown */
  filters?: TableFilter[];
  filtersOpen?: boolean;
  /** Filters in the query the tab last ran from the bar (0 after Clear) */
  filtersApplied?: number;
  /** Table tabs: column the rows are sorted by (from the grid header), or none for the default order */
  sort?: TableSort | null;
  /** Table tabs: columns removed from the query (grid header menu) */
  hiddenColumns?: string[];
};

/** Max rows the backend returns per query (MAX_ROWS in db/mod.rs) */
export const MAX_ROWS = 10_000;

type Workspace = {
  connections: ConnectionConfig[];
  /** Connection/database a new query opens on (the last one used in the tree) */
  focus: { connectionId: string; database: string } | null;
  tabs: Tab[];
  activeTabId: string | null;

  loadConnections: () => Promise<void>;
  /** Reopens the tabs saved by the last launch (idle) and keeps saving them as they change */
  restoreSession: () => void;
  setFocus: (connectionId: string, database: string) => void;
  browseTable: (connectionId: string, database: string, table: TabTable, view?: Tab["view"]) => void;
  /** Opens the diagram of a schema (or focuses its tab) */
  openDiagram: (connectionId: string, database: string, schema: string) => void;
  /** Opens a query tab (empty, or with `sql`) and returns its id */
  newQueryTab: (connectionId: string, database: string, sql?: string) => string;
  /** Opens `sql` in a new query tab, and runs it (as a user run) with `run` */
  openQuery: (connectionId: string, database: string, sql: string, options?: { run?: boolean }) => void;
  /** Opens a saved query in a tab linked to it (the open one if there is one), and runs it with `run` */
  openSaved: (saved: SavedQuery, options?: { run?: boolean }) => void;
  /** A saved query was created or updated: link `tabId` to it (not a table tab) and refresh its linked tabs */
  syncSaved: (saved: SavedQuery, tabId?: string) => void;
  /** A saved query was deleted: its tabs stay open, unlinked */
  unlinkSaved: (savedId: string) => void;
  closeTab: (id: string) => Promise<void>;
  closeConnectionTabs: (connectionId: string) => void;
  setActive: (id: string) => void;
  updateTab: (id: string, patch: Partial<Tab>) => void;
  /** `record`: a run the user asked for (Run, ⌘↵, Re-run…), which goes to the history */
  run: (id: string, options?: { sql?: string; record?: boolean }) => Promise<void>;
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
let sessionStarted = false;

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

    restoreSession: () => {
      // Once per launch (React's StrictMode runs effects twice in development)
      if (sessionStarted) return;
      sessionStarted = true;
      let saved: unknown = null;
      try {
        saved = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null");
      } catch {
        // Unreadable: start empty
      }
      const restored = restoredTabs(saved, get().connections);
      // They come back idle: a table tab loads its rows when it's shown (see `QueryTab`)
      if (restored.tabs.length && get().tabs.length === 0) set(restored);
      // Saved a moment after each change (typing in the editor changes the tabs on every key)
      let timer: ReturnType<typeof setTimeout> | undefined;
      useWorkspace.subscribe((state, previous) => {
        if (state.tabs === previous.tabs && state.activeTabId === previous.activeTabId) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          try {
            const { tabs, activeTabId } = useWorkspace.getState();
            localStorage.setItem(SESSION_KEY, JSON.stringify(sessionOf(tabs, activeTabId)));
          } catch {
            // Storage full or unavailable: the tabs just won't come back
          }
        }, 400);
      });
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
        // An idle one loads its rows once shown (QueryTab)
        return;
      }

      const engine = get().connections.find((c) => c.id === connectionId)?.engine ?? "postgres";
      const created = createTab({
        title: table.name,
        connectionId,
        database,
        table,
        view,
        sql: defaultTableQuery(engine, table.schema, table.name),
      });
      set((state) => ({ tabs: [...state.tabs, created], activeTabId: created.id, focus: { connectionId, database } }));

      // With the PK at hand the default query is ordered (stable pagination)
      void (async () => {
        try {
          const details = await fetchDetails(connectionId, database, table.schema, table.name);
          update(created.id, { sql: defaultTableQuery(engine, table.schema, table.name, details) });
        } catch {
          // The query still works without details
        }
        if (view === "data") await get().run(created.id);
      })();
    },

    openDiagram: (connectionId, database, schema) => {
      const existing = get().tabs.find(
        (t) => t.connectionId === connectionId && t.database === database && t.diagram?.schema === schema,
      );
      if (existing) {
        set({ activeTabId: existing.id });
        return;
      }
      // A SQLite file has a single schema (`main`): the connection's name says more
      const connection = get().connections.find((c) => c.id === connectionId);
      const title = connection?.engine === "sqlite" ? connection.name : schema;
      const created = createTab({ title, connectionId, database, sql: "", diagram: { schema } });
      set((state) => ({ tabs: [...state.tabs, created], activeTabId: created.id, focus: { connectionId, database } }));
    },

    newQueryTab: (connectionId, database, sql = "") => {
      const count = get().tabs.filter((t) => !t.table && !t.diagram).length + 1;
      const created = createTab({ title: translate("lib.queryTabTitle", { count }), connectionId, database, sql });
      set((state) => ({ tabs: [...state.tabs, created], activeTabId: created.id }));
      return created.id;
    },

    openQuery: (connectionId, database, sql, options = {}) => {
      if (!get().connections.some((c) => c.id === connectionId)) {
        toast(translate("lib.connectionGone"), "error");
        return;
      }
      const id = get().newQueryTab(connectionId, database, sql);
      set({ focus: { connectionId, database } });
      if (options.run) void get().run(id, { record: true });
    },

    openSaved: (saved, options = {}) => {
      const linked = get().tabs.find((t) => t.savedQueryId === saved.id);
      if (linked) {
        set({ activeTabId: linked.id, focus: { connectionId: linked.connectionId, database: linked.database } });
        if (options.run) void get().run(linked.id, { record: true });
        return;
      }
      if (!get().connections.some((c) => c.id === saved.connectionId)) {
        toast(translate("lib.connectionGone"), "error");
        return;
      }
      const created = createTab({
        title: saved.name,
        connectionId: saved.connectionId,
        database: saved.database,
        sql: saved.sql,
        savedQueryId: saved.id,
        savedSql: saved.sql,
      });
      set((state) => ({
        tabs: [...state.tabs, created],
        activeTabId: created.id,
        focus: { connectionId: saved.connectionId, database: saved.database },
      }));
      if (options.run) void get().run(created.id, { record: true });
    },

    syncSaved: (saved, tabId) =>
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.savedQueryId === saved.id || (t.id === tabId && !t.table)
            ? { ...t, title: saved.name, savedQueryId: saved.id, savedSql: saved.sql }
            : t,
        ),
      })),

    unlinkSaved: (savedId) =>
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.savedQueryId === savedId ? { ...t, savedQueryId: undefined, savedSql: undefined } : t,
        ),
      })),

    closeTab: async (id) => {
      const current = tab(id);
      if (!current) return;
      if (editCount(current) > 0) {
        const ok = await confirmDialog({
          title: translate("lib.unsavedChangesTitle"),
          message: translate("lib.unsavedChangesMessage", { title: current.title, count: editCount(current) }),
          confirmLabel: translate("lib.closeWithoutSaving"),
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

      // On a Production connection, anything that may write asks first
      const connection = get().connections.find((c) => c.id === current.connectionId);
      if (connection?.tagId === PRODUCTION_TAG_ID) {
        const risk = writeRisk(sql);
        if (risk.writes) {
          const ok = await confirmDialog({
            title: translate("lib.productionTitle"),
            message: translate(risk.destructive ? "lib.productionDestructive" : "lib.productionWrite", {
              name: connection.name,
            }),
            confirmLabel: translate("lib.productionRun"),
            danger: true,
          });
          if (!ok) return;
        }
      }

      const record = options.record === true;
      update(id, { status: "running" });
      try {
        const result = await withPassword(current.connectionId, () =>
          api.runQuery({ tabId: id, connectionId: current.connectionId, database: current.database, sql, record }),
        );
        const seconds = (result.elapsedMs / 1000).toFixed(3);
        const summary =
          result.kind === "rows"
            ? result.hasMore
              ? translate("lib.rowsInTruncated", {
                  count: result.rows.length,
                  seconds,
                  max: MAX_ROWS.toLocaleString(currentLocale()),
                })
              : translate("lib.rowsIn", { count: result.rows.length, seconds })
            : result.rowsAffected !== null
              ? translate("lib.executedInAffected", { seconds, affected: result.rowsAffected })
              : translate("lib.executedIn", { seconds });
        update(id, (t) => ({
          status: "done",
          result,
          executedSql: sql,
          edits: {},
          panel: result.kind === "command" ? "messages" : "results",
          log: [
            ...t.log,
            ...[...result.messages, summary].map((text) => ({ at: Date.now(), kind: "info" as const, text })),
          ].slice(-200),
        }));

        // It may have created or dropped objects (and the keys between them)
        if (result.kind === "command") {
          for (const area of ["objects", "schemaGraph"]) {
            void queryClient.invalidateQueries({ queryKey: [area, current.connectionId, current.database] });
          }
        }
      } catch (error) {
        const message = errorMessage(error);
        update(id, (t) => ({ status: "error", panel: "messages", log: log(t, "error", message) }));
      } finally {
        // The backend added it to the history (successful or not)
        if (record) void invalidateHistory();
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
      const connection = get().connections.find((c) => c.id === current.connectionId);
      if (connection?.tagId === PRODUCTION_TAG_ID) {
        const ok = await confirmDialog({
          title: translate("lib.productionTitle"),
          message: translate(changes.length === 1 ? "lib.productionSaveOne" : "lib.productionSaveOther", {
            count: changes.length,
            table: target.table,
            name: connection.name,
          }),
          confirmLabel: translate("lib.productionSave"),
          danger: true,
        });
        if (!ok) return;
      }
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
        toast(translate("lib.rowsUpdated", { count }), "success");
        update(id, (t) => ({
          saving: false,
          log: log(t, "info", translate("lib.rowsUpdatedIn", { count, table: target.table })),
        }));
        await get().run(id, { sql: current.executedSql });
      } catch (error) {
        const message = errorMessage(error);
        toast(translate("lib.saveChangesFailed"), "error");
        update(id, (t) => ({ saving: false, panel: "messages", log: log(t, "error", message) }));
      }
    },
  };
});
