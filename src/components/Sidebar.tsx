import { useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import {
  ChevronRight,
  Copy,
  Database,
  Eye,
  Folder,
  FolderOpen,
  ListTree,
  PanelLeftClose,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Settings2,
  Shapes,
  SquareTerminal,
  Table2,
  Unplug,
  X,
} from "lucide-react";
import { create } from "zustand";

import { api, errorMessage, type ConnectionConfig, type DbObject } from "../lib/api";
import { queryClient, useDatabases, useObjects, useSchemas } from "../lib/queries";
import { useSettings } from "../lib/settings";
import { useWorkspace } from "../lib/workspace";
import { openContextMenu } from "./ContextMenu";
import { EngineIcon } from "./EngineIcon";
import { SettingsDialog } from "./SettingsDialog";
import { IconButton, Spinner } from "./ui";

/** Nodos abiertos del árbol (por ruta); los que no están usan su valor por defecto */
const useTree = create<{ open: Record<string, boolean> }>(() => ({ open: {} }));

function useOpen(path: string, defaultOpen = false): [boolean, (value?: boolean) => void] {
  const stored = useTree((s) => s.open[path]);
  const open = stored ?? defaultOpen;
  const toggle = (value?: boolean) =>
    useTree.setState((s) => ({ open: { ...s.open, [path]: value ?? !open } }));
  return [open, toggle];
}

function forgetConnection(connectionId: string) {
  useTree.setState((s) => ({
    open: Object.fromEntries(Object.entries(s.open).filter(([path]) => !path.startsWith(`${connectionId}/`) && path !== connectionId)),
  }));
}

function Row({
  depth,
  open,
  onToggle,
  onClick,
  onContextMenu,
  onKeyDown,
  ref,
  icon,
  label,
  extra,
  selected = false,
  leaf = false,
  className = "",
}: {
  depth: number;
  open?: boolean;
  onToggle?: () => void;
  onClick?: () => void;
  onContextMenu?: (event: React.MouseEvent) => void;
  /** Hace la fila enfocable con el teclado */
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  ref?: Ref<HTMLDivElement>;
  icon: ReactNode;
  label: ReactNode;
  extra?: ReactNode;
  selected?: boolean;
  leaf?: boolean;
  className?: string;
}) {
  return (
    <div
      ref={ref}
      role="treeitem"
      aria-expanded={leaf ? undefined : open}
      tabIndex={onKeyDown ? -1 : undefined}
      onClick={onClick ?? onToggle}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      style={{ paddingLeft: depth * 14 + 6 }}
      className={`group flex min-h-7 items-center gap-1.5 rounded-md pr-1.5 outline-none focus:ring-1 focus:ring-inset ${
        selected ? "bg-selected text-white focus:ring-white/70" : "text-fg/90 hover:bg-hover focus:bg-hover focus:ring-accent"
      } ${className}`}
    >
      <span
        className="flex size-4 shrink-0 items-center justify-center text-faint"
        onClick={(event) => {
          if (leaf || !onToggle || !onClick) return;
          event.stopPropagation();
          onToggle();
        }}
      >
        {!leaf && <ChevronRight size={14} className={`transition-transform ${open ? "rotate-90" : ""}`} />}
      </span>
      <span className="flex shrink-0 items-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {extra}
    </div>
  );
}

function StatusRow({ depth, loading, error, onRetry }: { depth: number; loading: boolean; error: unknown; onRetry: () => void }) {
  if (loading) {
    return (
      <div style={{ paddingLeft: depth * 14 + 28 }} className="flex h-7 items-center gap-2 text-xs text-faint">
        <Spinner size={12} /> Cargando…
      </div>
    );
  }
  if (!error) return null;
  return (
    <div
      style={{ paddingLeft: depth * 14 + 28 }}
      className="py-1 pr-2 text-xs text-[#f87171] hover:underline"
      title="Reintentar"
      onClick={onRetry}
    >
      <span className="line-clamp-3 whitespace-pre-wrap break-words">{errorMessage(error)}</span>
    </div>
  );
}

export function Sidebar({ onNewConnection, onEditConnection }: { onNewConnection: () => void; onEditConnection: (c: ConnectionConfig) => void }) {
  const connections = useWorkspace((s) => s.connections);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pl-4 pr-2">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-fg">
          <Plug size={15} className="text-muted" />
          Conexiones
        </div>
        <div className="flex items-center">
          <IconButton label="Nueva conexión" onClick={onNewConnection}>
            <Plus size={16} />
          </IconButton>
          <IconButton label="Contraer todo" onClick={() => useTree.setState({ open: {} })}>
            <ListTree size={15} />
          </IconButton>
          <IconButton label="Configuración" onClick={() => setSettingsOpen(true)}>
            <Settings size={15} />
          </IconButton>
          <IconButton label="Ocultar barra lateral" onClick={() => useSettings.getState().set({ sidebarHidden: true })}>
            <PanelLeftClose size={15} />
          </IconButton>
        </div>
      </div>
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}

      <div role="tree" className="scroll-thin flex-1 overflow-y-auto px-1.5 py-2 text-[13px]">
        {connections.length === 0 && (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-xs text-muted">
            <Database size={28} className="text-faint" />
            Agrega una conexión a PostgreSQL o SQL Server para empezar.
            <button type="button" onClick={onNewConnection} className="rounded-md bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-hover">
              Nueva conexión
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

function ConnectionNode({ connection, onEdit }: { connection: ConnectionConfig; onEdit: () => void }) {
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
      { label: "Nueva consulta", icon: <SquareTerminal size={14} />, onSelect: () => newQueryTab(connection.id, defaultDb) },
      { label: "Recargar", icon: <RefreshCw size={14} />, onSelect: refresh },
      { label: "Editar conexión", icon: <Settings2 size={14} />, onSelect: onEdit },
      "separator",
      { label: "Desconectar", icon: <Unplug size={14} />, onSelect: disconnect, disabled: !connected },
    ]);

  return (
    <div className="mb-1">
      <Row
        depth={0}
        open={open}
        onToggle={() => toggle()}
        onContextMenu={menu}
        className="min-h-11"
        icon={
          <span className="relative">
            <EngineIcon engine={connection.engine} size={20} />
            {connected && <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border border-sidebar bg-ok" />}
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
              <IconButton label="Recargar" className="size-6" onClick={refresh}>
                <RefreshCw size={13} />
              </IconButton>
            )}
            <IconButton label="Editar conexión" className="size-6" onClick={onEdit}>
              <Settings2 size={13} />
            </IconButton>
          </span>
        }
      />
      {open && (
        <>
          <StatusRow depth={1} loading={databases.isLoading} error={databases.error} onRetry={() => databases.refetch()} />
          {databases.data?.map((database) => (
            <DatabaseNode key={database} connection={connection} database={database} defaultOpen={database === defaultDb} />
          ))}
        </>
      )}
    </div>
  );
}

function DatabaseNode({ connection, database, defaultOpen }: { connection: ConnectionConfig; database: string; defaultOpen: boolean }) {
  const path = `${connection.id}/${database}`;
  const [open, toggle] = useOpen(path, defaultOpen);
  const [schemasOpen, toggleSchemas] = useOpen(`${path}/schemas`, true);
  const schemas = useSchemas(connection.id, database, open && schemasOpen);
  const newQueryTab = useWorkspace((s) => s.newQueryTab);
  const setFocus = useWorkspace((s) => s.setFocus);

  return (
    <>
      <Row
        depth={1}
        open={open}
        onToggle={() => {
          toggle();
          setFocus(connection.id, database);
        }}
        onContextMenu={(event) =>
          openContextMenu(event, [
            { label: "Nueva consulta", icon: <SquareTerminal size={14} />, onSelect: () => newQueryTab(connection.id, database) },
            {
              label: "Recargar",
              icon: <RefreshCw size={14} />,
              onSelect: () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === connection.id && q.queryKey[2] === database }),
            },
          ])
        }
        icon={<Database size={15} className="text-accent" />}
        label={<span className="font-medium">{database}</span>}
      />
      {open && (
        <>
          <Row
            depth={2}
            open={schemasOpen}
            onToggle={() => toggleSchemas()}
            icon={schemasOpen ? <FolderOpen size={15} className="text-muted" /> : <Folder size={15} className="text-muted" />}
            label="Esquemas"
            extra={schemas.data && <span className="text-xs text-faint">{schemas.data.length}</span>}
          />
          {schemasOpen && (
            <>
              <StatusRow depth={3} loading={schemas.isLoading} error={schemas.error} onRetry={() => schemas.refetch()} />
              {schemas.data?.map((schema, index) => (
                <SchemaNode key={schema} connection={connection} database={database} schema={schema} defaultOpen={defaultOpen && index === 0} />
              ))}
            </>
          )}
        </>
      )}
    </>
  );
}

function SchemaNode({
  connection,
  database,
  schema,
  defaultOpen,
}: {
  connection: ConnectionConfig;
  database: string;
  schema: string;
  defaultOpen: boolean;
}) {
  const path = `${connection.id}/${database}/${schema}`;
  const [open, toggle] = useOpen(path, defaultOpen);
  const objects = useObjects(connection.id, database, schema, open);
  const tables = useMemo(() => objects.data?.filter((o) => o.kind === "table" || o.kind === "foreign_table") ?? [], [objects.data]);
  const views = useMemo(() => objects.data?.filter((o) => o.kind === "view" || o.kind === "materialized_view") ?? [], [objects.data]);

  return (
    <>
      <Row
        depth={3}
        open={open}
        onToggle={() => toggle()}
        icon={<Shapes size={15} className="text-[#a78bfa]" />}
        label={schema}
        extra={objects.isFetching && !objects.isLoading ? <Spinner size={12} className="text-faint" /> : null}
      />
      {open && (
        <>
          <StatusRow depth={4} loading={objects.isLoading} error={objects.error} onRetry={() => objects.refetch()} />
          {objects.data && (
            <>
              <ObjectFolder connection={connection} database={database} schema={schema} label="Tablas" kind="tables" objects={tables} defaultOpen={defaultOpen} />
              <ObjectFolder connection={connection} database={database} schema={schema} label="Vistas" kind="views" objects={views} defaultOpen={false} />
            </>
          )}
        </>
      )}
    </>
  );
}

function ObjectFolder({
  connection,
  database,
  schema,
  label,
  kind,
  objects,
  defaultOpen,
}: {
  connection: ConnectionConfig;
  database: string;
  schema: string;
  label: string;
  kind: "tables" | "views";
  objects: DbObject[];
  defaultOpen: boolean;
}) {
  const [open, toggle] = useOpen(`${connection.id}/${database}/${schema}/${kind}`, defaultOpen);
  const [filter, setFilter] = useState("");
  const filterInput = useRef<HTMLInputElement>(null);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const visible = useMemo(() => rankByName(objects, filter), [objects, filter]);

  // ↓ desde el buscador entra a la lista; ↑ en la primera fila vuelve al buscador
  const onRowKeyDown = (index: number) => (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      rows.current[Math.min(index + 1, visible.length - 1)]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (index > 0) rows.current[index - 1]?.focus();
      else filterInput.current?.focus();
    }
  };

  return (
    <>
      <Row
        depth={4}
        open={open}
        onToggle={() => toggle()}
        icon={open ? <FolderOpen size={15} className="text-muted" /> : <Folder size={15} className="text-muted" />}
        label={
          <span>
            {label} <span className="text-faint">({objects.length})</span>
          </span>
        }
      />
      {open && (
        <>
          {objects.length > 8 && (
            <div style={{ paddingLeft: 5 * 14 + 6 }} className="py-1 pr-1.5">
              <div className="flex h-7 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2 focus-within:border-accent">
                <Search size={13} className="shrink-0 text-faint" />
                <input
                  ref={filterInput}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setFilter("");
                    else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      rows.current[0]?.focus();
                    }
                  }}
                  placeholder={`Buscar ${label.toLowerCase()}…`}
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent text-xs text-fg outline-none placeholder:text-faint"
                />
                {filter && (
                  <button
                    type="button"
                    title="Limpiar"
                    onClick={() => {
                      setFilter("");
                      filterInput.current?.focus();
                    }}
                    className="shrink-0 text-faint hover:text-fg"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>
          )}
          {visible.map((object, index) => (
            <ObjectRow
              key={object.name}
              ref={(el) => {
                rows.current[index] = el;
              }}
              onKeyDown={onRowKeyDown(index)}
              connection={connection}
              database={database}
              schema={schema}
              object={object}
            />
          ))}
          {objects.length === 0 && (
            <div style={{ paddingLeft: 5 * 14 + 28 }} className="h-7 text-xs leading-7 text-faint">
              Sin {label.toLowerCase()}
            </div>
          )}
        </>
      )}
    </>
  );
}

/** Filters by substring and orders the most exact matches first: exact, then prefix, then by match position, then shorter names. */
function rankByName(objects: DbObject[], filter: string): DbObject[] {
  const needle = filter.trim().toLowerCase();
  if (!needle) return objects;
  return objects
    .map((object) => {
      const name = object.name.toLowerCase();
      return { object, name, index: name.indexOf(needle) };
    })
    .filter((m) => m.index !== -1)
    .sort((a, b) => {
      const tier = (m: { name: string; index: number }) => (m.name === needle ? 0 : m.index === 0 ? 1 : 2);
      return tier(a) - tier(b) || a.index - b.index || a.name.length - b.name.length || a.name.localeCompare(b.name);
    })
    .map((m) => m.object);
}

function ObjectRow({
  connection,
  database,
  schema,
  object,
  ref,
  onKeyDown,
}: {
  connection: ConnectionConfig;
  database: string;
  schema: string;
  object: DbObject;
  ref?: Ref<HTMLDivElement>;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  const browseTable = useWorkspace((s) => s.browseTable);
  const selected = useWorkspace((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab?.connectionId === connection.id && tab.database === database && tab.table?.schema === schema && tab.table?.name === object.name;
  });
  const table = { schema, name: object.name, kind: object.kind };
  const isView = object.kind === "view" || object.kind === "materialized_view";

  return (
    <Row
      depth={5}
      leaf
      selected={selected}
      ref={ref}
      onClick={() => browseTable(connection.id, database, table)}
      onKeyDown={(event) => {
        if (event.key === "Enter") browseTable(connection.id, database, table);
        else onKeyDown?.(event);
      }}
      onContextMenu={(event) =>
        openContextMenu(event, [
          { label: "Ver datos", icon: <Table2 size={14} />, onSelect: () => browseTable(connection.id, database, table, "data") },
          { label: "Ver estructura", icon: <ListTree size={14} />, onSelect: () => browseTable(connection.id, database, table, "structure") },
          "separator",
          { label: "Copiar nombre", icon: <Copy size={14} />, onSelect: () => navigator.clipboard.writeText(`${schema}.${object.name}`) },
        ])
      }
      icon={isView ? <Eye size={14} className={selected ? "text-white" : "text-[#38bdf8]"} /> : <Table2 size={14} className={selected ? "text-white" : "text-muted"} />}
      label={object.name}
    />
  );
}
