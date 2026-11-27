import { Folder as FolderIcon, FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";

import type { ConnectionConfig, Folder } from "../../api/api";
import { useT } from "../../i18n";
import { withAlpha } from "../../lib/color";
import { openFolderDialog } from "../../stores/dialogs";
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
  const drop = useDropIndicator("folder", folder.id);
  const { setFolderCollapsed, deleteFolder } = useLibrary.getState();
  const edit = () => openFolderDialog({ mode: "edit", folderId: folder.id });
  const t = useT();

  const remove = async () => {
    const count = connections.length;
    const ok = await confirmDialog({
      title: t("sidebar.deleteFolder"),
      message: t(
        count === 0
          ? "sidebar.deleteFolderConfirm"
          : count === 1
            ? "sidebar.deleteFolderConfirmOne"
            : "sidebar.deleteFolderConfirmMany",
        { name: folder.name, count },
      ),
      confirmLabel: t("common.delete"),
      danger: true,
    });
    if (ok) await deleteFolder(folder.id);
  };

  return (
    <div className="mb-1">
      <TreeRow
        depth={0}
        open={open}
        onToggle={() => void setFolderCollapsed(folder.id, open)}
        drop={drop}
        rowProps={{
          ...dragSource({ kind: "folder", id: folder.id }, true),
          ...dropZone({ kind: "folder", id: folder.id }, (dragged, event) => {
            if (dragged.kind === "connection") return "into";
            return dragged.id === folder.id ? null : half(event);
          }),
          // The second click of a double-click edits the folder instead of toggling it again
          onClickCapture: (event) => {
            if (event.detail > 1) event.stopPropagation();
          },
          onDoubleClick: edit,
          title: t("sidebar.folderTitle", { name: folder.name, count: connections.length }),
        }}
        onContextMenu={(event) =>
          openContextMenu(event, [
            {
              label: t("sidebar.newConnectionHere"),
              icon: <Plus size={14} />,
              onSelect: () => onNewConnection(folder.id),
            },
            { label: t("sidebar.editFolder"), icon: <Pencil size={14} />, onSelect: edit },
            "separator",
            { label: t("sidebar.deleteFolder"), icon: <Trash2 size={14} />, onSelect: remove, danger: true },
          ])
        }
        className="min-h-8"
        icon={
          open ? (
            <FolderOpen size={16} style={{ color: folder.color }} fill={withAlpha(folder.color, 0.25)} />
          ) : (
            <FolderIcon size={16} style={{ color: folder.color }} fill={withAlpha(folder.color, 0.25)} />
          )
        }
        label={<span className="pl-0.5 font-medium">{folder.name}</span>}
        extra={<span className="px-1 text-xs text-faint">{connections.length}</span>}
      />
      {open && (
        // biome-ignore lint/a11y/useSemanticElements: the children of a treeitem are a "group" (WAI-ARIA tree pattern), not a form fieldset
        <div role="group" className="ml-[13px] border-l border-line pl-1">
          {connections.map((connection) => (
            <ConnectionNode key={connection.id} connection={connection} onEdit={() => onEditConnection(connection)} />
          ))}
          {connections.length === 0 && (
            <div className="flex h-7 items-center pl-3 text-xs text-faint">{t("sidebar.dragConnectionsHere")}</div>
          )}
        </div>
      )}
    </div>
  );
}
