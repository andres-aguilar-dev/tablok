import { Database, ListTree, PanelLeftClose, Plug, Plus, Settings } from "lucide-react";
import { useState } from "react";

import type { ConnectionConfig } from "../../api/api";
import { useSettings } from "../../stores/settings";
import { useWorkspace } from "../../stores/workspace";
import { SettingsDialog } from "../dialogs/settingsDialog";
import { IconButton } from "../ui/iconButton";
import { ConnectionNode } from "./connectionNode";
import { useTree } from "./treeState";

export function Sidebar({
  onNewConnection,
  onEditConnection,
}: {
  onNewConnection: () => void;
  onEditConnection: (c: ConnectionConfig) => void;
}) {
  const connections = useWorkspace((s) => s.connections);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pl-4 pr-2">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-fg">
          <Plug size={15} className="text-muted" />
          Connections
        </div>
        <div className="flex items-center">
          <IconButton label="New connection" onClick={onNewConnection}>
            <Plus size={16} />
          </IconButton>
          <IconButton label="Collapse all" onClick={() => useTree.setState({ open: {} })}>
            <ListTree size={15} />
          </IconButton>
          <IconButton label="Settings" onClick={() => setSettingsOpen(true)}>
            <Settings size={15} />
          </IconButton>
          <IconButton label="Hide sidebar" onClick={() => useSettings.getState().set({ sidebarHidden: true })}>
            <PanelLeftClose size={15} />
          </IconButton>
        </div>
      </div>
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}

      <div role="tree" className="scroll-thin flex-1 overflow-y-auto px-1.5 py-2 text-[13px]">
        {connections.length === 0 && (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-xs text-muted">
            <Database size={28} className="text-faint" />
            Add a PostgreSQL or SQL Server connection to get started.
            <button
              type="button"
              onClick={onNewConnection}
              className="rounded-md bg-accent px-3 py-1.5 font-medium text-accent-fg hover:bg-accent-hover"
            >
              New connection
            </button>
          </div>
        )}
        {connections.map((connection) => (
          <ConnectionNode key={connection.id} connection={connection} onEdit={() => onEditConnection(connection)} />
        ))}
      </div>
    </div>
  );
}
