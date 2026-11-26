import { useEffect, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Database, MousePointerClick, Plus, SquareTerminal } from "lucide-react";

import type { ConnectionConfig } from "./lib/api";
import { stepZoom, useSettings } from "./lib/settings";
import { useWorkspace } from "./lib/workspace";
import { ConnectionDialog, emptyConnection } from "./components/ConnectionDialog";
import { ContextMenuHost } from "./components/ContextMenu";
import { ConfirmHost, PasswordPrompt, Toasts } from "./components/Overlays";
import { QueryTab } from "./components/QueryTab";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { Button } from "./components/ui";

export default function App() {
  const tabs = useWorkspace((s) => s.tabs);
  const activeTabId = useWorkspace((s) => s.activeTabId);
  const hasConnections = useWorkspace((s) => s.connections.length > 0);
  const sidebarHidden = useSettings((s) => s.sidebarHidden);
  const zoom = useSettings((s) => s.zoom);
  const [editing, setEditing] = useState<ConnectionConfig | null>(null);

  useEffect(() => {
    void useWorkspace.getState().loadConnections();
  }, []);

  useEffect(() => {
    // Con los datos de prueba del navegador no hay webview de Tauri
    if (isTauri()) void getCurrentWebview().setZoom(zoom);
  }, [zoom]);

  // ⌘+ / ⌘− cambian el tamaño de la interfaz, ⌘0 lo restablece
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.metaKey || event.altKey || event.ctrlKey) return;
      const direction = event.key === "+" || event.key === "=" ? 1 : event.key === "-" ? -1 : event.key === "0" ? 0 : null;
      if (direction === null) return;
      event.preventDefault();
      event.stopPropagation();
      stepZoom(direction);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const newTab = () => {
    const { focus, connections, newQueryTab } = useWorkspace.getState();
    const connection = connections.find((c) => c.id === focus?.connectionId) ?? connections[0];
    if (!connection) return setEditing(emptyConnection());
    const database = focus?.connectionId === connection.id ? focus.database : connection.database || (connection.engine === "postgres" ? "postgres" : "master");
    newQueryTab(connection.id, database);
  };

  return (
    <div className="flex h-full flex-col">
      {/* Barra de título: se arrastra la ventana desde aquí (los semáforos de macOS van encima) */}
      <div className="flex h-[38px] shrink-0 items-center justify-center border-b border-line bg-app" data-tauri-drag-region>
        <span className="pointer-events-none text-xs font-medium text-faint">Tablok</span>
      </div>

      <Group orientation="horizontal" className="min-h-0 flex-1">
        {!sidebarHidden && (
          <>
            <Panel id="sidebar" defaultSize={290} minSize={210} maxSize={520} groupResizeBehavior="preserve-pixel-size">
              <Sidebar onNewConnection={() => setEditing(emptyConnection())} onEditConnection={setEditing} />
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
                  <QueryTab tab={tab} active={tab.id === activeTabId} />
                </div>
              ))}
              {tabs.length === 0 && (
                <Welcome hasConnections={hasConnections} onNewConnection={() => setEditing(emptyConnection())} onNewTab={newTab} />
              )}
            </div>
          </div>
        </Panel>
      </Group>

      {editing && <ConnectionDialog initial={editing} onClose={() => setEditing(null)} />}
      <PasswordPrompt />
      <ConfirmHost />
      <ContextMenuHost />
      <Toasts />
    </div>
  );
}

function Welcome({ hasConnections, onNewConnection, onNewTab }: { hasConnections: boolean; onNewConnection: () => void; onNewTab: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 bg-surface px-8 text-center">
      <div className="flex size-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#3b82f6] to-[#1e3a8a] shadow-lg shadow-accent/20">
        <Database size={30} className="text-white" />
      </div>
      <div>
        <h1 className="text-lg font-semibold">Tablok</h1>
        <p className="mt-1 text-[13px] text-muted">Visor de PostgreSQL y SQL Server</p>
      </div>
      {hasConnections ? (
        <div className="flex flex-col gap-2 text-[13px] text-muted">
          <span className="flex items-center gap-2">
            <MousePointerClick size={15} className="text-faint" /> Haz clic en una tabla del árbol para ver sus datos
          </span>
          <span className="flex items-center gap-2">
            <SquareTerminal size={15} className="text-faint" /> o abre una consulta nueva con
            <button type="button" onClick={onNewTab} className="inline-flex size-6 items-center justify-center rounded-md bg-raised text-fg hover:bg-hover">
              <Plus size={14} />
            </button>
          </span>
        </div>
      ) : (
        <Button variant="primary" onClick={onNewConnection}>
          <Plus size={15} /> Nueva conexión
        </Button>
      )}
    </div>
  );
}
