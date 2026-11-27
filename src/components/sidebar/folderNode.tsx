import { Folder as FolderIcon, FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";

import type { ConnectionConfig, Folder } from "../../api/api";
import { confirmDialog } from "../../stores/feedback";
import { useLibrary } from "../../stores/library";
import { openContextMenu } from "../shell/contextMenu";
import { ConnectionNode } from "./connectionNode";
import { dragSource, dropZone, half, useDropIndicator } from "./dragState";
import { TreeRow } from "./treeRow";

/** A sidebar folder with its connections (one level: folders don't nest) */
export function FolderNode({
  folder,
  connections,
  onNewConnection,
  onEditConnection,
}: {
  folder: Folder;
  connections: ConnectionConfig[];
  onNewConnection: (folderId: string) => void;
  onEditConnection: (connection: ConnectionConfig) => void;
}) {
  const open = !folder.collapsed;
  const renaming = useLibrary((s) => s.renamingFolderId === folder.id);
  const drop = useDropIndicator("folder", folder.id);
  const { setFolderCollapsed, renameFolder, deleteFolder } = useLibrary.getState();
  const startRename = () => useLibrary.setState({ renamingFolderId: folder.id });

  const remove = async () => {
    const count = connections.length;
    const ok = await confirmDialog({
      title: "Delete folder",
      message:
        count > 0
          ? `Delete “${folder.name}”? Its ${count === 1 ? "connection moves" : `${count} connections move`} back to the top level.`
          : `Delete “${folder.name}”?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (ok) await deleteFolder(folder.id);
  };

  return (
    <div className="mb-1">
      <TreeRow
        depth={0}
        open={open}
        onToggle={() => {
          if (!renaming) void setFolderCollapsed(folder.id, open);
        }}
        drop={drop}
        rowProps={{
          ...dragSource({ kind: "folder", id: folder.id }, !renaming),
          ...dropZone({ kind: "folder", id: folder.id }, (dragged, event) => {
            if (dragged.kind === "connection") return "into";
            return dragged.id === folder.id ? null : half(event);
          }),
          // The second click of a double-click renames instead of toggling the folder again
          onClickCapture: (event) => {
            if (event.detail > 1) event.stopPropagation();
          },
          onDoubleClick: startRename,
          title: renaming ? undefined : `${folder.name} · ${connections.length} connection(s)`,
        }}
        onContextMenu={(event) =>
          openContextMenu(event, [
            { label: "New connection here", icon: <Plus size={14} />, onSelect: () => onNewConnection(folder.id) },
            { label: "Rename", icon: <Pencil size={14} />, onSelect: startRename },
            "separator",
            { label: "Delete folder", icon: <Trash2 size={14} />, onSelect: remove, danger: true },
          ])
        }
        className="min-h-8"
        icon={open ? <FolderOpen size={16} className="text-muted" /> : <FolderIcon size={16} className="text-muted" />}
        label={
          renaming ? (
            <RenameInput initial={folder.name} onDone={(name) => renameFolder(folder.id, name ?? folder.name)} />
          ) : (
            <span className="pl-0.5 font-medium">{folder.name}</span>
          )
        }
        extra={!renaming && <span className="px-1 text-xs text-faint">{connections.length}</span>}
      />
      {open && (
        // biome-ignore lint/a11y/useSemanticElements: the children of a treeitem are a "group" (WAI-ARIA tree pattern), not a form fieldset
        <div role="group" className="ml-[13px] border-l border-line pl-1">
          {connections.map((connection) => (
            <ConnectionNode key={connection.id} connection={connection} onEdit={() => onEditConnection(connection)} />
          ))}
          {connections.length === 0 && (
            <div className="flex h-7 items-center pl-3 text-xs text-faint">Drag connections here</div>
          )}
        </div>
      )}
    </div>
  );
}

/** Inline name editor: Enter or leaving the field saves, Escape cancels (`onDone(null)`) */
function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
    // A new folder goes after the others, possibly below an expanded one
    input.current?.scrollIntoView({ block: "nearest" });
  }, []);

  return (
    <input
      ref={input}
      defaultValue={initial}
      aria-label="Folder name"
      spellCheck={false}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(event.currentTarget.value);
        else if (event.key === "Escape") finish(null);
      }}
      onBlur={(event) => finish(event.currentTarget.value)}
      className="h-6 w-full min-w-0 rounded border border-accent bg-surface px-1.5 text-[13px] font-medium text-fg outline-none"
    />
  );
}
