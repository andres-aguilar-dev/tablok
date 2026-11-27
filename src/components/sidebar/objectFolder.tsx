import { Copy, Eye, Folder, FolderOpen, ListTree, Search, Table2, X } from "lucide-react";
import { type Ref, useMemo, useRef, useState } from "react";

import type { ConnectionConfig, DbObject } from "../../api/api";
import { useTableSizes } from "../../api/queries";
import { useT } from "../../i18n";
import { formatBytes } from "../../lib/format";
import { useSettings } from "../../stores/settings";
import { useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { TreeRow } from "./treeRow";
import { useOpen } from "./treeState";

export function ObjectFolder({
  connection,
  database,
  schema,
  kind,
  objects,
  defaultOpen,
  depth,
}: {
  connection: ConnectionConfig;
  database: string;
  schema: string;
  kind: "tables" | "views";
  objects: DbObject[];
  defaultOpen: boolean;
  /** Tree level of the folder row (its objects go one level deeper) */
  depth: number;
}) {
  const [open, toggle] = useOpen(`${connection.id}/${database}/${schema}/${kind}`, defaultOpen);
  const [filter, setFilter] = useState("");
  const filterInput = useRef<HTMLInputElement>(null);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const visible = useMemo(() => rankByName(objects, filter), [objects, filter]);
  const t = useT();
  const tables = kind === "tables";
  const label = t(tables ? "sidebar.tables" : "sidebar.views");
  // Sizes of the tables, once the folder is open (left out when the server doesn't tell them)
  const showSizes = useSettings((s) => s.showTableSizes) && tables;
  const sizes = useTableSizes(connection.id, database, schema, showSizes && open).data;

  // ↓ from the search box moves into the list; ↑ on the first row goes back to the search box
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
      <TreeRow
        depth={depth}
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
            <div style={{ paddingLeft: (depth + 1) * 14 + 6 }} className="py-1 pr-1.5">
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
                  placeholder={t(tables ? "sidebar.searchTables" : "sidebar.searchViews")}
                  spellCheck={false}
                  className="min-w-0 flex-1 bg-transparent text-xs text-fg outline-none placeholder:text-faint"
                />
                {filter && (
                  <button
                    type="button"
                    title={t("sidebar.clear")}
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
              depth={depth + 1}
              size={showSizes ? sizes?.[object.name] : undefined}
            />
          ))}
          {objects.length === 0 && (
            <div style={{ paddingLeft: (depth + 1) * 14 + 28 }} className="h-7 text-xs leading-7 text-faint">
              {t(tables ? "sidebar.noTables" : "sidebar.noViews")}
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
  depth,
  size,
}: {
  connection: ConnectionConfig;
  database: string;
  schema: string;
  object: DbObject;
  depth: number;
  /** Bytes on disk, shown at the right of the name */
  size?: number;
  ref?: Ref<HTMLDivElement>;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  const browseTable = useWorkspace((s) => s.browseTable);
  const selected = useWorkspace((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return (
      tab?.connectionId === connection.id &&
      tab.database === database &&
      tab.table?.schema === schema &&
      tab.table?.name === object.name
    );
  });
  const table = { schema, name: object.name, kind: object.kind };
  const isView = object.kind === "view" || object.kind === "materialized_view";
  const t = useT();

  return (
    <TreeRow
      depth={depth}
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
          {
            label: t("sidebar.viewData"),
            icon: <Table2 size={14} />,
            onSelect: () => browseTable(connection.id, database, table, "data"),
          },
          {
            label: t("sidebar.viewStructure"),
            icon: <ListTree size={14} />,
            onSelect: () => browseTable(connection.id, database, table, "structure"),
          },
          "separator",
          {
            label: t("sidebar.copyName"),
            icon: <Copy size={14} />,
            // A SQLite table of the file itself needs no `main.` prefix
            onSelect: () =>
              navigator.clipboard.writeText(
                connection.engine === "sqlite" && schema === "main" ? object.name : `${schema}.${object.name}`,
              ),
          },
        ])
      }
      icon={
        isView ? (
          <Eye size={14} className={selected ? "text-selected-fg" : "text-icon-view"} />
        ) : (
          <Table2 size={14} className={selected ? "text-selected-fg" : "text-muted"} />
        )
      }
      label={object.name}
      extra={
        size !== undefined && (
          <span
            className={`ml-auto shrink-0 pl-2 text-[11px] tabular-nums ${selected ? "text-selected-fg/70" : "text-faint"}`}
          >
            {formatBytes(size)}
          </span>
        )
      }
    />
  );
}
