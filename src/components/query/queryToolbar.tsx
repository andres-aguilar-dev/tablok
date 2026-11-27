import { AlignLeft, BookmarkPlus, ChevronDown, CopyPlus, Play, RotateCcw, Save, Square } from "lucide-react";
import { format as formatSql } from "sql-formatter";

import type { ConnectionConfig, Engine, TableDetails } from "../../api/api";
import { keys, queryClient } from "../../api/queries";
import { useT } from "../../i18n";
import { defaultDatabase, ENGINES } from "../../lib/engines";
import { tagName, tagOf } from "../../lib/library";
import { shiftShortcutLabel, shortcutLabel } from "../../lib/platform";
import { isLinkedDirty } from "../../lib/savedQueries";
import { useLibrary } from "../../stores/library";
import { saveTabAsNew, saveTabQuery } from "../../stores/savedQueries";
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
  const t = useT();
  const { run, cancel, updateTab } = useWorkspace.getState();
  const running = tab.status === "running";
  const tag = useLibrary((s) => tagOf(connection, s.tags));

  const format = () => {
    try {
      updateTab(tab.id, {
        sql: formatSql(tab.sql, {
          language: ENGINES[engine].formatter,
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
        const databases = queryClient.getQueryData<string[]>(keys.databases(c.id)) ?? [defaultDatabase(c)];
        return databases.map((database) => ({
          label: `${c.name} · ${database}`,
          icon: <ConnectionIcon connection={c} />,
          onSelect: () =>
            updateTab(tab.id, {
              connectionId: c.id,
              database,
              result: undefined,
              edits: {},
              status: "idle" as const,
              // Saved queries belong to a connection: on another one the tab is no longer linked
              ...(c.id === tab.connectionId ? {} : { savedQueryId: undefined, savedSql: undefined }),
            }),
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
              title={t("query.runWithShortcut", { shortcut: shortcutLabel("Enter") })}
            >
              <Play size={14} fill="currentColor" /> {t("query.run")}
            </Button>
            <Button
              variant="primary"
              className="rounded-l-none border-l border-black/20 px-1.5"
              disabled={running}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                openContextMenu({ clientX: rect.left - 150, clientY: rect.bottom + 4 }, [
                  { label: t("query.runEntireEditor"), icon: <Play size={13} />, onSelect: () => execute(true) },
                  { label: t("query.formatSql"), icon: <AlignLeft size={13} />, onSelect: format },
                ]);
              }}
            >
              <ChevronDown size={14} />
            </Button>
          </div>
          <IconButton
            label={t("query.stop")}
            disabled={!running}
            onClick={() => cancel(tab.id)}
            className={running ? "text-danger hover:text-danger" : ""}
          >
            <Square size={14} fill="currentColor" />
          </IconButton>

          <div className="mx-1 h-5 w-px bg-line" />
          <IconButton label={t("query.formatSql")} onClick={format}>
            <AlignLeft size={15} />
          </IconButton>
          <SaveQueryButton tab={tab} />
          {tab.table && (
            <IconButton
              label={t("query.restoreDefaultQuery")}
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
              {view === "data" ? t("query.viewData") : t("query.viewStructure")}
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={tab.table ? undefined : chooseConnection}
        className={`flex h-8 max-w-80 items-center gap-2 rounded-md border bg-surface px-2.5 text-[13px] ${tab.table ? "" : "hover:bg-hover"} ${tag ? "" : "border-line-strong"}`}
        style={tag ? { borderColor: tag.color } : undefined}
        title={`${tab.table ? t("query.tableConnection") : t("query.changeConnection")}${tag ? ` · ${tagName(tag, t)}` : ""}`}
      >
        <span className="size-2 shrink-0 rounded-full bg-ok" />
        {tag && <TagPill tag={tag} className="shrink-0" />}
        <span className="truncate">
          {connection?.name ?? t("query.noConnection")} <span className="text-muted">· {tab.database}</span>
        </span>
        {!tab.table && <ChevronDown size={14} className="shrink-0 text-muted" />}
      </button>
    </div>
  );
}

/** Saves the SQL as a saved query; a tab linked to one updates it, with "Save as new…" next to it */
function SaveQueryButton({ tab }: { tab: Tab }) {
  const t = useT();
  const shortcut = shiftShortcutLabel("S");
  if (!tab.savedQueryId) {
    return (
      <IconButton label={t("query.saveQueryWithShortcut", { shortcut })} onClick={() => saveTabQuery(tab.id)}>
        <BookmarkPlus size={15} />
      </IconButton>
    );
  }
  const dirty = isLinkedDirty(tab);
  return (
    <div className="flex items-center">
      <IconButton
        label={t(dirty ? "query.saveChangesToQuery" : "query.saveQueryNamed", { name: tab.title, shortcut })}
        onClick={() => saveTabQuery(tab.id)}
        className="relative rounded-r-none"
      >
        <Save size={15} />
        {dirty && <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent ring-1 ring-panel" />}
      </IconButton>
      <IconButton
        label={t("query.moreSaveOptions")}
        aria-haspopup="menu"
        className="h-8 w-4 rounded-l-none"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          openContextMenu({ clientX: rect.left - 28, clientY: rect.bottom + 4 }, [
            { label: t("query.saveAsNew"), icon: <CopyPlus size={13} />, onSelect: () => saveTabAsNew(tab.id) },
          ]);
        }}
      >
        <ChevronDown size={12} />
      </IconButton>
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
