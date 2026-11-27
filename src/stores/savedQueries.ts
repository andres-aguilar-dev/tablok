import { api, errorMessage, type SavedQuery } from "../api/api";
import { invalidateSavedQueries, keys, queryClient } from "../api/queries";
import { t } from "../i18n";
import { safeFileName } from "../lib/platform";
import { openSaveQueryDialog } from "./dialogs";
import { confirmDialog, toast } from "./feedback";
import { useWorkspace } from "./workspace";

/** Error of the backend for a saved query that no longer exists (`saved_queries.rs`): compared, never shown */
const SAVED_QUERY_GONE = "The saved query no longer exists";

const tabById = (id: string) => useWorkspace.getState().tabs.find((t) => t.id === id);

/** Keeps the cached list in step right away (the refetch confirms it) */
function cacheSaved(saved: SavedQuery) {
  queryClient.setQueryData<SavedQuery[]>(keys.savedQueries, (old) =>
    old ? [...old.filter((q) => q.id !== saved.id), saved] : old,
  );
  void invalidateSavedQueries();
}

/**
 * Save button / ⌘⇧S: a tab linked to a saved query updates it; any other tab asks for a name.
 * If the linked query was deleted meanwhile, the tab is unlinked and asks for a name.
 */
export async function saveTabQuery(tabId: string) {
  const tab = tabById(tabId);
  if (!tab?.sql.trim()) {
    if (tab) toast(t("lib.noSqlToSave"), "info");
    return;
  }
  if (!tab.savedQueryId) {
    openSaveQueryDialog({ mode: "save", tabId });
    return;
  }
  try {
    const saved = await api.saveQuery({
      id: tab.savedQueryId,
      connectionId: tab.connectionId,
      database: tab.database,
      name: tab.title,
      sql: tab.sql,
    });
    useWorkspace.getState().syncSaved(saved);
    cacheSaved(saved);
    toast(t("lib.savedNamed", { name: saved.name }), "success");
  } catch (error) {
    const message = errorMessage(error);
    if (message !== SAVED_QUERY_GONE) return toast(message, "error");
    // Deleted meanwhile: save it again under a name
    useWorkspace.getState().unlinkSaved(tab.savedQueryId);
    void invalidateSavedQueries();
    toast(t("lib.savedQueryDeleted"), "info");
    openSaveQueryDialog({ mode: "save", tabId });
  }
}

/** "Save as new…": always asks for a name, and links the tab to the new query */
export function saveTabAsNew(tabId: string) {
  if (!tabById(tabId)?.sql.trim()) return toast(t("lib.noSqlToSave"), "info");
  openSaveQueryDialog({ mode: "save", tabId });
}

/** Saves the tab's SQL as a new query named `name`, links the tab to it, and optionally writes a .sql file */
export async function createFromTab(tabId: string, name: string, alsoFile: boolean): Promise<boolean> {
  const tab = tabById(tabId);
  if (!tab) return false;
  try {
    const saved = await api.saveQuery({
      id: null,
      connectionId: tab.connectionId,
      database: tab.database,
      name,
      sql: tab.sql,
    });
    useWorkspace.getState().syncSaved(saved, tabId);
    cacheSaved(saved);
    toast(t("lib.savedNamed", { name: saved.name }), "success");
    if (alsoFile) await exportSaved(saved);
    return true;
  } catch (error) {
    toast(errorMessage(error), "error");
    return false;
  }
}

export async function renameSaved(savedId: string, name: string): Promise<boolean> {
  try {
    const saved = await api.renameSavedQuery(savedId, name);
    // Only the name changed: linked tabs keep their (maybe edited) SQL and saved snapshot
    useWorkspace.setState((state) => ({
      tabs: state.tabs.map((t) => (t.savedQueryId === saved.id ? { ...t, title: saved.name } : t)),
    }));
    cacheSaved(saved);
    return true;
  } catch (error) {
    toast(errorMessage(error), "error");
    return false;
  }
}

export async function deleteSaved(saved: SavedQuery) {
  const ok = await confirmDialog({
    title: t("lib.deleteSavedTitle"),
    message: t("lib.deleteSavedMessage", { name: saved.name }),
    confirmLabel: t("common.delete"),
    danger: true,
  });
  if (!ok) return;
  try {
    await api.deleteSavedQuery(saved.id);
    useWorkspace.getState().unlinkSaved(saved.id);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
  void invalidateSavedQueries();
}

/** Asks where to save and writes the query as `<name>.sql` */
export async function exportSaved(saved: Pick<SavedQuery, "name" | "sql">) {
  try {
    const path = await api.exportSql(safeFileName(saved.name, "query"), saved.sql);
    if (path) toast(t("lib.savedTo", { path }), "success");
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}
