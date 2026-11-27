import { AlignLeft, ChevronDown, CopyPlus, EyeOff, Filter, Play, Save, Square } from "lucide-react";
import { useDeferredValue, useMemo } from "react";
import { format as formatSql } from "sql-formatter";

import type { ConnectionConfig, Engine } from "../../api/api";
import { keys, queryClient } from "../../api/queries";
import { type MessageKey, useT } from "../../i18n";
import { defaultDatabase, ENGINES } from "../../lib/engines";
import { tagName, tagOf } from "../../lib/library";
import { shiftShortcutLabel, shortcutLabel } from "../../lib/platform";
import { isLinkedDirty } from "../../lib/savedQueries";
import { useLibrary } from "../../stores/library";
import { saveTabAsNew, saveTabQuery } from "../../stores/savedQueries";
import { type Tab, type TabView, tableViews, useWorkspace } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { Button } from "../ui/button";
import { EngineIcon } from "../ui/engineIcon";
import { IconButton } from "../ui/iconButton";
import { TagPill } from "../ui/tagBadge";

const VIEW_LABELS: Record<TabView, MessageKey> = {
  data: "query.viewData",
  structure: "query.viewStructure",
  ddl: "query.viewDdl",
  storage: "query.viewStorage",
};

/** `sql` formatted, or null if it's empty, already formatted or can't be parsed */
function formattedSql(sql: string, engine: Engine): string | null {
  if (!sql.trim()) return null;
  try {
    const result = formatSql(sql, { language: ENGINES[engine].formatter, keywordCase: "upper" });
    return result.trim() === sql.trim() ? null : result;
  } catch {
    // SQL the formatter can't parse: nothing to offer
    return null;
  }
}

/** Run / format controls, Data–Structure switch and the tab's connection picker */
export function QueryToolbar({
  tab,
  connection,
  engine,
  execute,
  filterable,
  activeFilters,
  onShowAllColumns,
}: {
  tab: Tab;
  connection: ConnectionConfig | undefined;
  engine: Engine;
  /** Runs the selection / statement under the cursor, or the whole editor */
  execute: (whole?: boolean) => void;
  /** A table tab whose columns are known: shows the Filter button */
  filterable: boolean;
  /** Filters in the query last applied from the bar, shown on the Filter button */
  activeFilters: number;
  /** Puts back the columns removed from the query (shown while there are some) */
  onShowAllColumns: () => void;
}) {
  const t = useT();
  const { cancel, updateTab } = useWorkspace.getState();
  const running = tab.status === "running";
  const tag = useLibrary((s) => tagOf(connection, s.tags));

  // The formatted SQL, only when formatting would change something (the Format button shows then)
  // (from a deferred copy of the SQL, so formatting a long script doesn't slow down typing)
  const sql = useDeferredValue(tab.sql);
  const formatted = useMemo(() => formattedSql(sql, engine), [sql, engine]);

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
          icon: <EngineIcon engine={c.engine} size={13} />,
          trailing: <ConnectionTag connection={c} />,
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
          <Button
            variant="primary"
            className="pl-2.5"
            onClick={() => execute()}
            disabled={running}
            title={t("query.runWithShortcut", { shortcut: shortcutLabel("Enter") })}
          >
            <Play size={14} fill="currentColor" /> {t("query.run")}
          </Button>
          <IconButton
            label={t("query.stop")}
            disabled={!running}
            onClick={() => cancel(tab.id)}
            className={running ? "text-danger hover:text-danger" : ""}
          >
            <Square size={14} fill="currentColor" />
          </IconButton>

          <div className="mx-1 h-5 w-px bg-line" />
          {formatted !== null && (
            <Button
              variant="ghost"
              onClick={() => {
                // From the current SQL: the deferred copy may be a keystroke behind
                const next = formattedSql(tab.sql, engine);
                if (next !== null) updateTab(tab.id, { sql: next });
              }}
              className="px-2 text-xs"
            >
              <AlignLeft size={14} /> {t("query.format")}
            </Button>
          )}
          <SaveQueryButton tab={tab} />
          {filterable && (
            <Button
              variant="ghost"
              title={t("query.filterTitle")}
              aria-pressed={Boolean(tab.filtersOpen)}
              onClick={() => updateTab(tab.id, { filtersOpen: !tab.filtersOpen })}
              className={`px-2 text-xs ${tab.filtersOpen ? "bg-hover text-fg" : ""}`}
            >
              <Filter size={14} /> {t("query.filter")}
              {activeFilters > 0 && (
                <span className="rounded-full bg-accent px-1.5 text-[10px] leading-4 font-semibold text-accent-fg">
                  {activeFilters}
                </span>
              )}
            </Button>
          )}
          {filterable && (tab.hiddenColumns?.length ?? 0) > 0 && (
            <Button
              variant="ghost"
              title={t("query.showAllColumns", { count: tab.hiddenColumns?.length ?? 0 })}
              onClick={onShowAllColumns}
              className="px-2 text-xs text-muted"
            >
              <EyeOff size={14} />
              {tab.hiddenColumns?.length === 1
                ? t("query.hiddenColumnsOne")
                : t("query.hiddenColumnsOther", { count: tab.hiddenColumns?.length ?? 0 })}
            </Button>
          )}
        </>
      )}

      <div className="flex-1" />

      {tab.table && (
        <div className="flex h-8 rounded-md border border-line-strong bg-surface p-0.5">
          {tableViews(tab.table.kind).map((view) => (
            <button
              key={view}
              type="button"
              onClick={() => {
                updateTab(tab.id, { view });
              }}
              className={`rounded px-3 text-xs font-medium transition-colors ${tab.view === view ? "bg-raised text-fg shadow" : "text-muted hover:text-fg"}`}
            >
              {t(VIEW_LABELS[view])}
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
      <Button
        variant="ghost"
        title={t("query.saveQueryWithShortcut", { shortcut })}
        onClick={() => saveTabQuery(tab.id)}
        className="px-2 text-xs"
      >
        <Save size={14} /> {t("query.saveQuery")}
      </Button>
    );
  }
  const dirty = isLinkedDirty(tab);
  return (
    <div className="flex items-center">
      <Button
        variant="ghost"
        title={t(dirty ? "query.saveChangesToQuery" : "query.saveQueryNamed", { name: tab.title, shortcut })}
        onClick={() => saveTabQuery(tab.id)}
        className="relative rounded-r-none px-2 text-xs"
      >
        <Save size={14} /> {t("query.saveQuery")}
        {dirty && <span className="absolute top-1 right-0.5 size-1.5 rounded-full bg-accent ring-1 ring-panel" />}
      </Button>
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

/** Tag of a connection in the connection picker (nothing without one) */
function ConnectionTag({ connection }: { connection: ConnectionConfig }) {
  const tag = useLibrary((s) => tagOf(connection, s.tags));
  return tag ? <TagPill tag={tag} /> : null;
}
