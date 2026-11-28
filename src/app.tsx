import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { MousePointerClick, Plus, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { api, type ConnectionConfig, errorMessage } from "./api/api";
import wordmarkDark from "./assets/wordmark-dark.png";
import wordmarkLight from "./assets/wordmark-light.png";
import { DiagramTab } from "./components/diagram/diagramTab";
import { ConnectionDialog, emptyConnection } from "./components/dialogs/connectionDialog";
import { FolderDialog } from "./components/dialogs/folderDialog";
import { LanguageDialog } from "./components/dialogs/languageDialog";
import { SaveQueryDialog } from "./components/dialogs/saveQueryDialog";
import { SettingsDialog } from "./components/dialogs/settingsDialog";
import { QueryTab } from "./components/query/queryTab";
import { ContextMenuHost } from "./components/shell/contextMenu";
import { ConfirmHost, PasswordPrompt, Toasts } from "./components/shell/overlays";
import { TabBar } from "./components/shell/tabBar";
import { Sidebar } from "./components/sidebar/sidebar";
import { Button } from "./components/ui/button";
import { DEFAULT_LANGUAGE, t, useT } from "./i18n";
import { useResolvedTheme } from "./lib/appearance";
import { defaultDatabase } from "./lib/engines";
import { isMac, isOnlyModKey } from "./lib/platform";
import { closeSettings, openSettings, useDialogs } from "./stores/dialogs";
import { toast } from "./stores/feedback";
import { useLibrary } from "./stores/library";
import { stepZoom, useSettings, type ZoomDirection } from "./stores/settings";
import { useWorkspace } from "./stores/workspace";

export default function App() {
  const tabs = useWorkspace((s) => s.tabs);
  const activeTabId = useWorkspace((s) => s.activeTabId);
  const hasConnections = useWorkspace((s) => s.connections.length > 0);
  const sidebarHidden = useSettings((s) => s.sidebarHidden);
  const zoom = useSettings((s) => s.zoom);
  const language = useSettings((s) => s.language);
  const [editing, setEditing] = useState<ConnectionConfig | null>(null);

  const settingsOpen = useDialogs((s) => s.settingsOpen);
  const folderDialog = useDialogs((s) => s.folder);
  const saveQueryDialog = useDialogs((s) => s.saveQuery);

  useEffect(() => {
    // The tabs of the last launch come back once the connections are known (those of deleted ones don't)
    void useWorkspace
      .getState()
      .loadConnections()
      // Without the connections nothing can be restored, and saving now would overwrite the saved tabs
      .then(() => useWorkspace.getState().restoreSession())
      .catch(() => {});
    useLibrary
      .getState()
      .load()
      .catch((error) => toast(t("shell.loadLibraryFailed", { error: errorMessage(error) }), "error"));
  }, []);

  // macOS app menu: Tablok › Settings… (⌘,)
  useEffect(() => {
    if (!isTauri()) return;
    const unlisten = listen("open-settings", openSettings);
    return () => void unlisten.then((stop) => stop());
  }, []);

  // The native menu and file dialogs follow the UI language
  useEffect(() => {
    if (!isTauri()) return;
    api.setLanguage(language ?? DEFAULT_LANGUAGE).catch(() => {});
    document.documentElement.lang = language ?? DEFAULT_LANGUAGE;
  }, [language]);

  useEffect(() => {
    // With the browser mock data there's no Tauri webview
    if (isTauri()) void getCurrentWebview().setZoom(zoom);
  }, [zoom]);

  // ⌘+ / ⌘− change the UI size, ⌘0 resets it (Ctrl on Windows)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isOnlyModKey(event)) return;
      const direction =
        event.key === "+" || event.key === "=" ? 1 : event.key === "-" ? -1 : event.key === "0" ? 0 : null;
      if (direction === null) return;
      event.preventDefault();
      event.stopPropagation();
      stepZoom(direction);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // In the installed app, a right click outside the app's own menus would show the webview's menu
  // (Reload, Inspect…): only text fields keep their native one (cut / copy / paste)
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const onMenu = (event: MouseEvent) => {
      const target = event.target as Element | null;
      // Right-clicking selected text also keeps it (Copy)
      const selection = window.getSelection();
      if (selection?.toString() && target && selection.containsNode(target, true)) return;
      if (!target?.closest?.('input, textarea, [contenteditable="true"], .cm-editor')) event.preventDefault();
    };
    window.addEventListener("contextmenu", onMenu);
    return () => window.removeEventListener("contextmenu", onMenu);
  }, []);

  // In the installed app, F5 / Ctrl+R / ⌘R would reload the webview and drop every open tab
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const onKey = (event: KeyboardEvent) => {
      const reload = event.key === "F5" || (isOnlyModKey(event) && event.key.toLowerCase() === "r");
      if (reload) event.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const newTab = () => {
    const { focus, connections, newQueryTab } = useWorkspace.getState();
    const connection = connections.find((c) => c.id === focus?.connectionId) ?? connections[0];
    if (!connection) return setEditing(emptyConnection());
    const database = focus?.connectionId === connection.id ? focus.database : defaultDatabase(connection);
    newQueryTab(connection.id, database);
  };

  // macOS menu: File › New Query (⌘T) and File › Close Tab (⌘W, which no longer closes the window)
  const newTabRef = useRef(newTab);
  newTabRef.current = newTab;
  useEffect(() => {
    if (!isTauri()) return;
    const listeners = [
      listen("new-query", () => newTabRef.current()),
      // View › Zoom In / Zoom Out / Actual Size
      listen<ZoomDirection>("zoom", (event) => stepZoom(event.payload)),
      listen("close-tab", () => {
        const { activeTabId, closeTab } = useWorkspace.getState();
        if (activeTabId) void closeTab(activeTabId);
      }),
    ];
    return () => {
      for (const unlisten of listeners) void unlisten.then((stop) => stop());
    };
  }, []);

  return (
    <div className="flex h-full flex-col">
      {/* Title bar: drags the window (the macOS traffic lights sit on top). Elsewhere the window has the native one. */}
      {isMac && (
        <div
          className="flex h-[30px] shrink-0 items-center justify-center border-b border-line bg-app"
          data-tauri-drag-region
        >
          <span className="pointer-events-none text-xs font-medium text-faint">Tablok</span>
        </div>
      )}

      <Group orientation="horizontal" className="min-h-0 flex-1">
        {!sidebarHidden && (
          <>
            <Panel id="sidebar" defaultSize={290} minSize={210} maxSize={520} groupResizeBehavior="preserve-pixel-size">
              <Sidebar
                onNewConnection={(folderId) => setEditing({ ...emptyConnection(), folderId: folderId ?? null })}
                onEditConnection={setEditing}
              />
            </Panel>
            <Separator className="w-px" />
          </>
        )}
        <Panel id="main" minSize={480}>
          <div className="flex h-full flex-col bg-panel">
            <TabBar onNewTab={newTab} />
            <div className="relative min-h-0 flex-1">
              {tabs.map((tab) => (
                <div key={tab.id} className={tab.id === activeTabId ? "absolute inset-0" : "hidden"}>
                  {tab.diagram ? (
                    <DiagramTab
                      connectionId={tab.connectionId}
                      database={tab.database}
                      schema={tab.diagram.schema}
                      active={tab.id === activeTabId}
                    />
                  ) : (
                    <QueryTab tab={tab} active={tab.id === activeTabId} />
                  )}
                </div>
              ))}
              {tabs.length === 0 && (
                <Welcome
                  hasConnections={hasConnections}
                  onNewConnection={() => setEditing(emptyConnection())}
                  onNewTab={newTab}
                />
              )}
            </div>
          </div>
        </Panel>
      </Group>

      {editing && <ConnectionDialog initial={editing} onClose={() => setEditing(null)} />}
      {settingsOpen && <SettingsDialog onClose={closeSettings} />}
      {folderDialog && (
        <FolderDialog key={folderDialog.mode === "edit" ? folderDialog.folderId : "new"} state={folderDialog} />
      )}
      {saveQueryDialog && (
        <SaveQueryDialog
          key={saveQueryDialog.mode === "save" ? saveQueryDialog.tabId : saveQueryDialog.savedId}
          state={saveQueryDialog}
        />
      )}
      {language === null && <LanguageDialog />}
      <PasswordPrompt />
      <ConfirmHost />
      <ContextMenuHost />
      <Toasts />
    </div>
  );
}

function Welcome({
  hasConnections,
  onNewConnection,
  onNewTab,
}: {
  hasConnections: boolean;
  onNewConnection: () => void;
  onNewTab: () => void;
}) {
  const theme = useResolvedTheme((s) => s.theme);
  const t = useT();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 bg-surface px-8 text-center">
      <img
        src={theme === "light" ? wordmarkLight : wordmarkDark}
        alt="Tablok"
        className="w-[300px] max-w-full select-none"
        draggable={false}
      />
      <p className="text-[13px] text-muted">{t("shell.welcomeSubtitle")}</p>
      <div className="h-px w-72 max-w-full bg-line" />
      {hasConnections ? (
        <div className="flex flex-col items-center gap-2.5 text-[13px] text-muted">
          <span className="flex items-center gap-2">
            <MousePointerClick size={15} className="text-faint" /> {t("shell.welcomeClickTable")}
          </span>
          <span className="flex items-center gap-2">
            {t("shell.welcomeOrNewQuery")}
            <button
              type="button"
              onClick={onNewTab}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-raised px-2.5 text-fg hover:bg-hover"
            >
              <SquareTerminal size={14} /> {t("shell.newQuery")}
            </button>
          </span>
        </div>
      ) : (
        <Button variant="primary" onClick={onNewConnection}>
          <Plus size={15} /> {t("shell.createFirstConnection")}
        </Button>
      )}
    </div>
  );
}
