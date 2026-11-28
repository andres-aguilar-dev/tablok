// Open tabs saved between launches (pure helpers): what each tab was, not its results or edits
import type { ConnectionConfig } from "../api/api";
import { type Tab, tableViews } from "../stores/workspace";

/** What's kept of a tab: where it points, its SQL and its filters / sort */
export type SavedTab = Pick<
  Tab,
  | "id"
  | "title"
  | "connectionId"
  | "database"
  | "table"
  | "diagram"
  | "view"
  | "sql"
  | "savedQueryId"
  | "savedSql"
  | "filters"
  | "filtersOpen"
  | "filtersApplied"
  | "sort"
  | "hiddenColumns"
>;

export type SavedSession = { version: 1; tabs: SavedTab[]; activeTabId: string | null };

export const SESSION_KEY = "tablok-session";

export function sessionOf(tabs: Tab[], activeTabId: string | null): SavedSession {
  return {
    version: 1,
    activeTabId,
    tabs: tabs.map((tab) => ({
      id: tab.id,
      title: tab.title,
      connectionId: tab.connectionId,
      database: tab.database,
      table: tab.table,
      diagram: tab.diagram,
      view: tab.view,
      sql: tab.sql,
      savedQueryId: tab.savedQueryId,
      savedSql: tab.savedSql,
      filters: tab.filters,
      filtersOpen: tab.filtersOpen,
      filtersApplied: tab.filtersApplied,
      sort: tab.sort,
      hiddenColumns: tab.hiddenColumns,
    })),
  };
}

/**
 * The saved tabs that still make sense: their connection still exists. They come back idle (no
 * results), and the active tab is kept if it survived (else the first one).
 */
export function restoredTabs(
  saved: unknown,
  connections: ConnectionConfig[],
): { tabs: Tab[]; activeTabId: string | null } {
  const session = saved as Partial<SavedSession> | null;
  if (session?.version !== 1 || !Array.isArray(session.tabs)) return { tabs: [], activeTabId: null };
  const known = new Set(connections.map((connection) => connection.id));
  const tabs: Tab[] = session.tabs
    .filter(
      (tab): tab is SavedTab =>
        typeof tab?.id === "string" &&
        typeof tab.connectionId === "string" &&
        typeof tab.sql === "string" &&
        known.has(tab.connectionId),
    )
    .map((tab) => ({
      ...tab,
      title: tab.title || "Query",
      database: tab.database ?? "",
      view: tab.table && tableViews(tab.table.kind).includes(tab.view) ? tab.view : "data",
      status: "idle",
      saving: false,
      edits: {},
      panel: "results",
      log: [],
    }));
  const activeTabId = tabs.some((tab) => tab.id === session.activeTabId)
    ? (session.activeTabId ?? null)
    : (tabs[0]?.id ?? null);
  return { tabs, activeTabId };
}
