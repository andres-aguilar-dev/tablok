import { Database, FolderPlus, ListTree, PanelLeftClose, Plug, Plus, Settings } from "lucide-react";
import { useMemo } from "react";

import type { ConnectionConfig } from "../../api/api";
import { groupConnections } from "../../lib/library";
import { openFolderDialog, openSettings } from "../../stores/dialogs";
import { useLibrary } from "../../stores/library";
import { useSettings } from "../../stores/settings";
import { useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { IconButton } from "../ui/iconButton";
import { ConnectionNode } from "./connectionNode";
import { dropZone, useDrag, useDropIndicator } from "./dragState";
import { FolderNode } from "./folderNode";
import { useTree } from "./treeState";

export function Sidebar({
  onNewConnection,
  onEditConnection,
}: {
  /** New connection, optionally inside a folder */
  onNewConnection: (folderId?: string) => void;
  onEditConnection: (c: ConnectionConfig) => void;
}) {
  const connections = useWorkspace((s) => s.connections);
  const folders = useLibrary((s) => s.folders);
  const groups = useMemo(() => groupConnections(connections, folders), [connections, folders]);
  const empty = connections.length === 0 && folders.length === 0;
  // "Collapse all" only shows when a connection is expanded (everything below a connection is inside it)
  const canCollapse = useTree((s) => connections.some((c) => s.open[c.id]));

  const addMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    openContextMenu({ clientX: rect.left, clientY: rect.bottom + 4 }, [
      { label: "New connection", icon: <Plug size={14} />, onSelect: () => onNewConnection() },
      { label: "New folder", icon: <FolderPlus size={14} />, onSelect: () => openFolderDialog({ mode: "new" }) },
    ]);
  };

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pl-4 pr-2">
        <div className="text-[13px] font-semibold text-fg">Connections</div>
        <div className="flex items-center">
          {canCollapse && (
            <IconButton label="Collapse all" onClick={() => useTree.setState({ open: {} })}>
              <ListTree size={15} />
            </IconButton>
          )}
          <IconButton label="New connection or folder" aria-haspopup="menu" onClick={addMenu}>
            <Plus size={16} />
          </IconButton>
          <IconButton label="Settings" onClick={openSettings}>
            <Settings size={15} />
          </IconButton>
          <IconButton label="Hide sidebar" onClick={() => useSettings.getState().set({ sidebarHidden: true })}>
            <PanelLeftClose size={15} />
          </IconButton>
        </div>
      </div>

      <div role="tree" className="scroll-thin flex flex-1 flex-col overflow-y-auto px-1.5 py-2 text-[13px]">
        {empty && (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-xs text-muted">
            <Database size={28} className="text-faint" />
            Add a PostgreSQL or SQL Server connection to get started.
            <button
              type="button"
              onClick={() => onNewConnection()}
              className="rounded-md bg-accent px-3 py-1.5 font-medium text-accent-fg hover:bg-accent-hover"
            >
              New connection
            </button>
          </div>
        )}
        {groups.folders.map(({ folder, connections }) => (
          <FolderNode
            key={folder.id}
            folder={folder}
            connections={connections}
            onNewConnection={onNewConnection}
            onEditConnection={onEditConnection}
          />
        ))}
        {groups.root.map((connection) => (
          <ConnectionNode key={connection.id} connection={connection} onEdit={() => onEditConnection(connection)} />
        ))}
        <RootDropZone />
      </div>
    </div>
  );
}

/** The free space below the tree: dropping a connection there takes it out of its folder */
function RootDropZone() {
  const dragged = useDrag((s) => s.dragged);
  const over = useDropIndicator("root", null) !== null;
  const connections = useWorkspace((s) => s.connections);
  const fromFolder = dragged?.kind === "connection" && Boolean(connections.find((c) => c.id === dragged.id)?.folderId);

  return (
    <div
      className="flex min-h-10 flex-1 flex-col"
      {...dropZone({ kind: "root", id: null }, (item) => (item.kind === "connection" ? "into" : null))}
    >
      {fromFolder && (
        <div
          className={`mt-1 flex h-9 items-center justify-center rounded-md border border-dashed text-xs transition-colors ${
            over ? "border-accent bg-accent/10 text-fg" : "border-line-strong text-faint"
          }`}
        >
          Drop here to move out of the folder
        </div>
      )}
    </div>
  );
}
