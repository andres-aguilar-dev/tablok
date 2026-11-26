import { RefreshCw, Settings2, SquareTerminal, Unplug } from "lucide-react";

import { api, type ConnectionConfig } from "../../api/api";
import { queryClient, useDatabases } from "../../api/queries";
import { useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { EngineIcon } from "../ui/engineIcon";
import { IconButton } from "../ui/iconButton";
import { Spinner } from "../ui/spinner";
import { DatabaseNode } from "./databaseNode";
import { StatusRow, TreeRow } from "./treeRow";
import { forgetConnection, useOpen } from "./treeState";

export function ConnectionNode({ connection, onEdit }: { connection: ConnectionConfig; onEdit: () => void }) {
  const [open, toggle] = useOpen(connection.id);
  const databases = useDatabases(connection.id, open);
  const newQueryTab = useWorkspace((s) => s.newQueryTab);
  const closeConnectionTabs = useWorkspace((s) => s.closeConnectionTabs);
  const defaultDb = connection.database || (connection.engine === "postgres" ? "postgres" : "master");
  const connected = databases.isSuccess;

  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === connection.id });
  const disconnect = async () => {
    await api.disconnect(connection.id);
    closeConnectionTabs(connection.id);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[1] === connection.id });
    forgetConnection(connection.id);
  };

  const menu = (event: React.MouseEvent) =>
    openContextMenu(event, [
      { label: "New query", icon: <SquareTerminal size={14} />, onSelect: () => newQueryTab(connection.id, defaultDb) },
      { label: "Refresh", icon: <RefreshCw size={14} />, onSelect: refresh },
      { label: "Edit connection", icon: <Settings2 size={14} />, onSelect: onEdit },
      "separator",
      { label: "Disconnect", icon: <Unplug size={14} />, onSelect: disconnect, disabled: !connected },
    ]);

  return (
    <div className="mb-1">
      <TreeRow
        depth={0}
        open={open}
        onToggle={() => toggle()}
        onContextMenu={menu}
        className="min-h-11"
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
            <span className="truncate font-medium">{connection.name}</span>
            <span className="truncate text-xs text-faint">
              {connection.host}:{connection.port}
            </span>
          </div>
        }
        extra={
          <span className="hidden items-center group-hover:flex" onClick={(e) => e.stopPropagation()}>
            {databases.isFetching ? (
              <Spinner size={13} className="mx-2 text-faint" />
            ) : (
              <IconButton label="Refresh" className="size-6" onClick={refresh}>
                <RefreshCw size={13} />
              </IconButton>
            )}
            <IconButton label="Edit connection" className="size-6" onClick={onEdit}>
              <Settings2 size={13} />
            </IconButton>
          </span>
        }
      />
      {open && (
        <>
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
