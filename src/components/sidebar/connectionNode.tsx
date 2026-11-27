import { Check, CornerUpLeft, Folder, FolderInput, RefreshCw, Settings2, SquareTerminal, Unplug } from "lucide-react";

import { api, type ConnectionConfig } from "../../api/api";
import { queryClient, useDatabases } from "../../api/queries";
import { t as translate, useT } from "../../i18n";
import { connectionSubtitle, defaultDatabase } from "../../lib/engines";
import { byOrder, dropTarget, tagOf } from "../../lib/library";
import { useLibrary } from "../../stores/library";
import { useWorkspace } from "../../stores/workspace";
import { type MenuItem, openContextMenu } from "../shell/contextMenu";
import { EngineIcon } from "../ui/engineIcon";
import { IconButton } from "../ui/iconButton";
import { Spinner } from "../ui/spinner";
import { TagPill } from "../ui/tagBadge";
import { DatabaseNode } from "./databaseNode";
import { dragSource, dropZone, half, useDropIndicator } from "./dragState";
import { SavedQueriesNode } from "./savedQueriesNode";
import { StatusRow, TreeRow } from "./treeRow";
import { forgetConnection, useOpen } from "./treeState";

/** Second menu of "Move to folder…": the top level and every folder (the current one checked) */
function moveMenu(connection: ConnectionConfig): MenuItem[] {
  const { folders, moveConnection } = useLibrary.getState();
  const current = connection.folderId ?? null;
  const move = (folderId: string | null) => {
    const target = dropTarget(useWorkspace.getState().connections, connection.id, { folderId });
    if (target) void moveConnection(connection.id, target.folderId, target.index);
  };
  return [
    {
      label: translate("sidebar.topLevel"),
      icon: current === null ? <Check size={14} /> : <CornerUpLeft size={14} />,
      disabled: current === null,
      onSelect: () => move(null),
    },
    "separator",
    ...byOrder(folders).map((folder) => ({
      label: folder.name,
      icon: current === folder.id ? <Check size={14} /> : <Folder size={14} />,
      disabled: current === folder.id,
      onSelect: () => move(folder.id),
    })),
  ];
}

export function ConnectionNode({ connection, onEdit }: { connection: ConnectionConfig; onEdit: () => void }) {
  const [open, toggle] = useOpen(connection.id);
  const databases = useDatabases(connection.id, open);
  const newQueryTab = useWorkspace((s) => s.newQueryTab);
  const closeConnectionTabs = useWorkspace((s) => s.closeConnectionTabs);
  const defaultDb = defaultDatabase(connection);
  const connected = databases.isSuccess;
  const tag = useLibrary((s) => tagOf(connection, s.tags));
  const hasFolders = useLibrary((s) => s.folders.length > 0);
  const drop = useDropIndicator("connection", connection.id);
  const t = useT();

  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === connection.id });
  const disconnect = async () => {
    await api.disconnect(connection.id);
    closeConnectionTabs(connection.id);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[1] === connection.id });
    forgetConnection(connection.id);
  };

  const menu = (event: React.MouseEvent) =>
    openContextMenu(event, [
      {
        label: t("sidebar.newQuery"),
        icon: <SquareTerminal size={14} />,
        onSelect: () => newQueryTab(connection.id, defaultDb),
      },
      { label: t("common.refresh"), icon: <RefreshCw size={14} />, onSelect: refresh },
      { label: t("sidebar.editConnection"), icon: <Settings2 size={14} />, onSelect: onEdit },
      {
        label: t("sidebar.moveToFolder"),
        icon: <FolderInput size={14} />,
        disabled: !hasFolders && !connection.folderId,
        // The menu has no submenus: a second one opens in the same place
        onSelect: () => openContextMenu(event, moveMenu(connection)),
      },
      "separator",
      { label: t("common.disconnect"), icon: <Unplug size={14} />, onSelect: disconnect, disabled: !connected },
    ]);

  return (
    <div className="mb-1">
      <TreeRow
        depth={0}
        open={open}
        onToggle={() => toggle()}
        onContextMenu={menu}
        className="min-h-11"
        drop={drop}
        rowProps={{
          ...dragSource({ kind: "connection", id: connection.id }),
          ...dropZone({ kind: "connection", id: connection.id }, (dragged, event) =>
            dragged.kind === "connection" && dragged.id !== connection.id ? half(event) : null,
          ),
        }}
        icon={
          <span className="relative">
            <EngineIcon engine={connection.engine} size={20} />
            {connected && (
              <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-sidebar bg-ok" />
            )}
          </span>
        }
        label={
          <div className="flex min-w-0 flex-col pl-1 leading-tight">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">{connection.name}</span>
              {tag && <TagPill tag={tag} className="min-w-7" />}
            </span>
            <span
              className="truncate text-xs text-faint"
              title={connection.engine === "sqlite" ? connection.path : undefined}
            >
              {connectionSubtitle(connection)}
            </span>
          </div>
        }
        extra={
          <span className="hidden items-center group-hover:flex" onClick={(e) => e.stopPropagation()}>
            {databases.isFetching ? (
              <Spinner size={13} className="mx-2 text-faint" />
            ) : (
              <IconButton label={t("common.refresh")} className="size-6" onClick={refresh}>
                <RefreshCw size={13} />
              </IconButton>
            )}
            <IconButton label={t("sidebar.editConnection")} className="size-6" onClick={onEdit}>
              <Settings2 size={13} />
            </IconButton>
          </span>
        }
      />
      {open && (
        <>
          <SavedQueriesNode connection={connection} />
          <StatusRow
            depth={1}
            loading={databases.isLoading}
            error={databases.error}
            onRetry={() => databases.refetch()}
          />
          {databases.data?.map((database) => (
            <DatabaseNode
              key={database}
              connection={connection}
              database={database}
              defaultOpen={database === defaultDb}
            />
          ))}
        </>
      )}
    </div>
  );
}
