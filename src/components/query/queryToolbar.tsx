import { AlignLeft, ChevronDown, Play, RotateCcw, Square } from "lucide-react";
import { format as formatSql } from "sql-formatter";

import type { ConnectionConfig, Engine, TableDetails } from "../../api/api";
import { keys, queryClient } from "../../api/queries";
import { tagOf } from "../../lib/library";
import { shortcutLabel } from "../../lib/platform";
import { useLibrary } from "../../stores/library";
import { defaultTableQuery } from "../../stores/settings";
import { type Tab, useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { Button } from "../ui/button";
import { EngineIcon } from "../ui/engineIcon";
import { IconButton } from "../ui/iconButton";
import { TagDot, TagPill } from "../ui/tagBadge";

/** Run / format controls, Data–Structure switch and the tab's connection picker */
export function QueryToolbar({
  tab,
  connection,
  engine,
  details,
  execute,
}: {
  tab: Tab;
  connection: ConnectionConfig | undefined;
  engine: Engine;
  /** Details of the edited table, used to rebuild its default query */
  details: TableDetails | undefined;
  /** Runs the selection / statement under the cursor, or the whole editor */
  execute: (whole?: boolean) => void;
}) {
  const { run, cancel, updateTab } = useWorkspace.getState();
  const running = tab.status === "running";
  const tag = useLibrary((s) => tagOf(connection, s.tags));

  const format = () => {
    try {
      updateTab(tab.id, {
        sql: formatSql(tab.sql, {
          language: engine === "postgres" ? "postgresql" : "transactsql",
          keywordCase: "upper",
        }),
      });
    } catch {
      // SQL the formatter can't parse: leave it as is
    }
  };

  const chooseConnection = (event: React.MouseEvent) => {
    const { connections } = useWorkspace.getState();
    openContextMenu(
      {
        clientX: event.currentTarget.getBoundingClientRect().left,
        clientY: event.currentTarget.getBoundingClientRect().bottom + 4,
      },
      connections.flatMap((c) => {
        const databases = queryClient.getQueryData<string[]>(keys.databases(c.id)) ?? [
          c.database || (c.engine === "postgres" ? "postgres" : "master"),
        ];
        return databases.map((database) => ({
          label: `${c.name} · ${database}`,
          icon: <ConnectionIcon connection={c} />,
          onSelect: () =>
            updateTab(tab.id, { connectionId: c.id, database, result: undefined, edits: {}, status: "idle" as const }),
        }));
      }),
    );
  };

  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
      {tab.view === "data" && (
        <>
          <div className="flex">
            <Button
              variant="primary"
              className="rounded-r-none pl-2.5"
              onClick={() => execute()}
              disabled={running}
              title={`Run (${shortcutLabel("Enter")})`}
            >
              <Play size={14} fill="currentColor" /> Run
            </Button>
            <Button
              variant="primary"
              className="rounded-l-none border-l border-black/20 px-1.5"
              disabled={running}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                openContextMenu({ clientX: rect.left - 150, clientY: rect.bottom + 4 }, [
                  { label: "Run entire editor", icon: <Play size={13} />, onSelect: () => execute(true) },
                  { label: "Format SQL", icon: <AlignLeft size={13} />, onSelect: format },
                ]);
              }}
            >
              <ChevronDown size={14} />
            </Button>
          </div>
          <IconButton
            label="Stop"
            disabled={!running}
            onClick={() => cancel(tab.id)}
            className={running ? "text-danger hover:text-danger" : ""}
          >
            <Square size={14} fill="currentColor" />
          </IconButton>

          <div className="mx-1 h-5 w-px bg-line" />
          <IconButton label="Format SQL" onClick={format}>
            <AlignLeft size={15} />
          </IconButton>
          {tab.table && (
            <IconButton
              label="Restore default query"
              onClick={() =>
                updateTab(tab.id, { sql: defaultTableQuery(engine, tab.table!.schema, tab.table!.name, details) })
              }
            >
              <RotateCcw size={15} />
            </IconButton>
          )}
        </>
      )}

      <div className="flex-1" />

      {tab.table && (
        <div className="flex h-8 rounded-md border border-line-strong bg-surface p-0.5">
          {(["data", "structure"] as const).map((view) => (
            <button
              key={view}
              type="button"
              onClick={() => {
                updateTab(tab.id, { view });
                if (view === "data" && tab.status === "idle") void run(tab.id);
              }}
              className={`rounded px-3 text-xs font-medium transition-colors ${tab.view === view ? "bg-raised text-fg shadow" : "text-muted hover:text-fg"}`}
            >
              {view === "data" ? "Data" : "Structure"}
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={tab.table ? undefined : chooseConnection}
        className={`flex h-8 max-w-80 items-center gap-2 rounded-md border bg-surface px-2.5 text-[13px] ${tab.table ? "" : "hover:bg-hover"} ${tag ? "" : "border-line-strong"}`}
        style={tag ? { borderColor: tag.color } : undefined}
        title={`${tab.table ? "Table connection" : "Change connection"}${tag ? ` · ${tag.name}` : ""}`}
      >
        <span className="size-2 shrink-0 rounded-full bg-ok" />
        {tag && <TagPill tag={tag} className="shrink-0" />}
        <span className="truncate">
          {connection?.name ?? "No connection"} <span className="text-muted">· {tab.database}</span>
        </span>
        {!tab.table && <ChevronDown size={14} className="shrink-0 text-muted" />}
      </button>
    </div>
  );
}

/** Engine icon with the connection's tag color, for the connection picker */
function ConnectionIcon({ connection }: { connection: ConnectionConfig }) {
  const tag = useLibrary((s) => tagOf(connection, s.tags));
  return (
    <span className="relative flex">
      <EngineIcon engine={connection.engine} size={13} />
      {tag && <TagDot color={tag.color} className="absolute -right-1 -bottom-1 size-1.5 ring-1 ring-raised" />}
    </span>
  );
}
