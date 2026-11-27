import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { api, type Cell, errorMessage } from "../../api/api";
import { useDetails, withPassword } from "../../api/queries";
import { t } from "../../i18n";
import { buildChanges, editability, editTarget } from "../../lib/editing";
import { ENGINES } from "../../lib/engines";
import {
  categoryOfType,
  type FilterColumn,
  type FilterOp,
  filterProblem,
  isActiveFilter,
  newFilter,
  type TableFilter,
  temporalKind,
  whereClause,
} from "../../lib/filters";
import { foreignKeyOf, referencedRowQuery } from "../../lib/foreignKeys";
import { writeRisk } from "../../lib/safety";
import type { TableSort } from "../../lib/sql";
import { confirmDialog } from "../../stores/feedback";
import { saveTabQuery } from "../../stores/savedQueries";
import { defaultTableQuery, useSettings } from "../../stores/settings";
import { editCount, type Tab, useWorkspace } from "../../stores/workspace";
import { FilterBar } from "./filterBar";
import { type CellRect, FkPopover, type ReferencedRow } from "./fkPopover";
import { QueryToolbar } from "./queryToolbar";
import type { ForeignKeyActions } from "./resultsGrid";
import { ResultsPanel } from "./resultsPanel";
import { SqlEditor, type SqlEditorHandle } from "./sqlEditor";
import { StorageView } from "./storageView";
import { DdlView, StructureView } from "./structureView";
import { useCompletionSchema } from "./useCompletionSchema";
import { useSaveQueryShortcut, useSaveShortcut } from "./useSaveShortcut";

const EMPTY = new Set<number>();

export function QueryTab({ tab, active }: { tab: Tab; active: boolean }) {
  const connection = useWorkspace((s) => s.connections.find((c) => c.id === tab.connectionId));
  const { run, updateTab, setEdit, discard, save } = useWorkspace.getState();
  const editor = useRef<SqlEditorHandle>(null);
  const [filter, setFilter] = useState("");
  const engine = connection?.engine ?? "postgres";
  const pending = editCount(tab);

  const target = useMemo(
    () => editTarget(tab.result, tab.table ? { schema: tab.table.schema, table: tab.table.name } : undefined),
    [tab.result, tab.table],
  );
  const details = useDetails(tab.connectionId, tab.database, target);
  // (the read-only reason is a message: recomputed when the language changes)
  const language = useSettings((s) => s.language);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `language` changes the reason's text
  const edit = useMemo(
    () => editability(tab.result, engine, target, details.data, connection?.readOnly ?? false),
    [tab.result, engine, target, details.data, connection?.readOnly, language],
  );
  const keyColumns = useMemo(() => new Set(edit.editable ? edit.keys.map((k) => k.index) : []), [edit]);

  /** Before paging or re-running, avoid losing edits by accident */
  const confirmDiscard = useCallback(async () => {
    const current = useWorkspace.getState().tabs.find((t) => t.id === tab.id);
    if (!current || editCount(current) === 0) return true;
    const count = editCount(current);
    return confirmDialog({
      title: t("query.unsavedChangesTitle"),
      message: t(count === 1 ? "query.unsavedChangesLostOne" : "query.unsavedChangesLostOther", { count }),
      confirmLabel: t("query.discardAndContinue"),
      danger: true,
    });
  }, [tab.id]);

  const execute = useCallback(
    async (whole = false) => {
      if (!(await confirmDiscard())) return;
      const sql = whole ? tab.sql : (editor.current?.runnableText() ?? tab.sql);
      setFilter("");
      void run(tab.id, { sql, record: true });
    },
    [confirmDiscard, run, tab.id, tab.sql],
  );

  const rerun = async () => {
    if (!(await confirmDiscard())) return;
    void run(tab.id, { sql: tab.executedSql, record: true });
  };

  const saveChanges = useCallback(() => {
    if (!edit.editable || !tab.result || editCount(tab) === 0 || tab.saving) return;
    void save(tab.id, edit.target, buildChanges(tab.result, tab.edits, edit.keys));
  }, [edit, tab, save]);

  useSaveShortcut(active, saveChanges);
  const saveQuery = useCallback(() => void saveTabQuery(tab.id), [tab.id]);
  useSaveQueryShortcut(active, saveQuery);

  // Filter bar and header sorting of table tabs: they need the table's columns (and its key, for the ORDER BY)
  const table = tab.table;
  // The table's own details, not the result's: the bar stays usable after a filter fails (no result)
  const tableDetails = useDetails(
    tab.connectionId,
    tab.database,
    table ? { schema: table.schema, table: table.name } : null,
  );
  const filterable = Boolean(table && tableDetails.data);
  const filterColumns = useMemo<FilterColumn[]>(
    () =>
      tableDetails.data?.columns.map((column) => ({
        name: column.name,
        // money compares only with quoted values in Postgres: written as text
        category: /^money$/i.test(column.dataType)
          ? "text"
          : (tab.result?.columns.find((result) => result.name === column.name)?.category ??
            categoryOfType(column.dataType)),
        temporal: temporalKind(column.dataType),
      })) ?? [],
    [tableDetails.data, tab.result?.columns],
  );
  const setFilters = useCallback((filters: TableFilter[]) => updateTab(tab.id, { filters }), [updateTab, tab.id]);
  // Values that don't fit their column are marked once an Apply finds one; the server's error if it fails anyway
  const [showProblems, setShowProblems] = useState(false);
  const [filterError, setFilterError] = useState<string | null>(null);

  /** Rewrites the table query with these filters, sort and removed columns, and runs it */
  const runTableQuery = async (
    filters: TableFilter[],
    sort: TableSort | null,
    hidden: string[] = tab.hiddenColumns ?? [],
  ) => {
    // While a query runs the new state would show without its rows (run() skips it)
    if (!table || !tableDetails.data || tab.status === "running") return;
    if (
      filters.some((filter) =>
        filterProblem(
          filter,
          filterColumns.find((c) => c.name === filter.column),
        ),
      )
    ) {
      setShowProblems(true);
      updateTab(tab.id, { filters, filtersOpen: true });
      return;
    }
    if (!(await confirmDiscard())) return;
    const category = (name: string) => filterColumns.find((column) => column.name === name)?.category;
    const where = whereClause(filters, engine, category);
    const sql = defaultTableQuery(engine, table.schema, table.name, tableDetails.data, where, sort, hidden);
    setFilter("");
    setShowProblems(false);
    setFilterError(null);
    updateTab(tab.id, {
      sql,
      filters,
      sort,
      hiddenColumns: hidden,
      filtersApplied: filters.filter(isActiveFilter).length,
    });
    // Like the Data / Structure switch: browsing a table doesn't go to the history
    await run(tab.id, { sql });
    const after = useWorkspace.getState().tabs.find((t) => t.id === tab.id);
    if (after?.status === "error" && filters.some(isActiveFilter)) {
      setFilterError(after.log[after.log.length - 1]?.text.split("\n")[0] ?? null);
    }
  };

  const tableColumnNames = useMemo(() => new Set(filterColumns.map((column) => column.name)), [filterColumns]);

  /** Grid header click: ascending, then descending, then back to the default order (or a set direction, from its menu) */
  const sortBy = (column: string, descending?: boolean) => {
    const current = tab.sort?.column === column ? tab.sort : null;
    const next =
      descending !== undefined
        ? { column, descending }
        : !current
          ? { column, descending: false }
          : !current.descending
            ? { column, descending: true }
            : null;
    void runTableQuery(tab.filters ?? [], next);
  };

  /** Header menu: leaves the column out of the query (filters and sort stay), or puts them all back */
  const hideColumn = (column: string) => {
    const hidden = [...new Set([...(tab.hiddenColumns ?? []), column])];
    // Sorting by a removed column still works (ORDER BY doesn't need it in the list)
    void runTableQuery(tab.filters ?? [], tab.sort ?? null, hidden);
  };
  const showAllColumns = () => void runTableQuery(tab.filters ?? [], tab.sort ?? null, []);

  // Foreign keys of the table the result comes from: clicking one of their cells shows the row it points to
  const [fkPanel, setFkPanel] = useState<{
    anchor: CellRect;
    target: string;
    row: ReferencedRow;
    /** The same lookup without the row cap, for "Open in new query" */
    sql: string | null;
  } | null>(null);
  // Its own session per tab: a slow lookup doesn't hold up the tree's metadata, and it can be cancelled
  const fkSlot = `fk:${tab.id}`;
  const closeFkPanel = useCallback(() => {
    setFkPanel((current) => {
      if (current?.row.status === "loading") void api.cancelQuery(fkSlot).catch(() => {});
      return null;
    });
  }, [fkSlot]);
  const fkActions = useMemo<ForeignKeyActions | undefined>(() => {
    const table = details.data;
    const fks = table?.foreignKeys ?? [];
    const result = tab.result;
    if (!table || !fks.length || result?.kind !== "rows") return undefined;
    /** The table column behind a result column: only columns of that same table (not aliases or expressions) */
    const columnOf = (col: number) => {
      const column = result.columns[col];
      if (!column || column.category === "binary") return undefined;
      if (column.source && (column.source.schema !== table.schema || column.source.table !== table.name))
        return undefined;
      return column.source?.column ?? column.name;
    };
    return {
      isForeignKey: (col) => {
        const name = columnOf(col);
        return name !== undefined && foreignKeyOf(name, fks) !== null;
      },
      onScroll: closeFkPanel,
      onOpen: (col, row, anchor) => {
        const state = useWorkspace.getState();
        // Stale click (the tab changed or got a new result meanwhile)
        if (state.activeTabId !== tab.id || state.tabs.find((t) => t.id === tab.id)?.result !== result) return;
        const name = columnOf(col);
        const fk = name ? foreignKeyOf(name, fks) : null;
        if (!fk) return;
        const indexOf = (column: string) => result.columns.findIndex((_, i) => columnOf(i) === column);
        const lookup = (limit: number) =>
          referencedRowQuery(
            engine,
            fk,
            (column) => {
              const index = indexOf(column);
              return index < 0 ? undefined : (result.rows[row]?.[index] ?? null);
            },
            (column) => result.columns[indexOf(column)]?.category,
            limit,
          );
        const sql = lookup(1);
        const target = `${fk.refSchema ? `${fk.refSchema}.` : ""}${fk.refTable}`;
        // (a lookup still running for the previous cell just finishes first: they share the session,
        // and its result is ignored below; cancelling it here could cancel this one instead)
        setFkPanel({ anchor, target, row: sql ? { status: "loading" } : { status: "missing" }, sql: lookup(0) });
        if (!sql) return;
        const show = (next: ReferencedRow) =>
          // Only if this lookup is still the one shown (another cell may have been clicked meanwhile)
          setFkPanel((current) => (current?.anchor === anchor ? { ...current, row: next } : current));
        // Not a run of the tab: no history, no Production prompt (it's a SELECT)
        const lookUp = (retry: boolean): Promise<void> =>
          withPassword(tab.connectionId, () =>
            api.runQuery({ tabId: fkSlot, connectionId: tab.connectionId, database: tab.database, sql, record: false }),
          )
            .then((found) =>
              show(
                found.kind === "rows" && found.rows.length ? { status: "found", result: found } : { status: "missing" },
              ),
            )
            .catch((error) => {
              const message = errorMessage(error);
              // A cancel meant for a panel closed a moment ago can land on this lookup: try once more
              if (message === "Query cancelled") return retry ? lookUp(false) : undefined;
              show({ status: "error", message });
            });
        void lookUp(true);
      },
    };
  }, [details.data, tab.result, tab.id, tab.connectionId, tab.database, engine, fkSlot, closeFkPanel]);
  // A new result (or another tab) leaves the panel behind
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes when the result changes
  useEffect(() => closeFkPanel(), [tab.result, active]);

  /** Cell menu: adds "column = value" (or "<>", or IS [NOT] NULL) to the filters and applies them */
  const filterByValue = (column: string, value: Cell, exclude: boolean) => {
    const op: FilterOp = value === null ? (exclude ? "notNull" : "isNull") : exclude ? "neq" : "eq";
    const filters = [
      ...(tab.filters ?? []).filter(isActiveFilter),
      { ...newFilter(column), op, value: value ?? "", exact: true },
    ];
    updateTab(tab.id, { filtersOpen: true });
    void runTableQuery(filters, tab.sort ?? null);
  };

  // A table tab that never ran (reopened from the last launch) loads its rows when it's shown, by
  // whichever way it becomes active. Only if its SQL just reads: the editor may hold anything
  // (a DELETE typed there must never re-run by itself)
  useEffect(() => {
    if (!active || !tab.table || tab.view !== "data" || tab.status !== "idle" || tab.result) return;
    if (writeRisk(tab.sql).writes) return;
    void run(tab.id);
  }, [active, tab.table, tab.view, tab.status, tab.result, tab.sql, tab.id, run]);

  const completion = useCompletionSchema(tab, details.data);
  const defaultSchema = ENGINES[engine].defaultSchema;

  return (
    <div className="flex h-full flex-col bg-panel">
      <QueryToolbar
        tab={tab}
        connection={connection}
        engine={engine}
        execute={execute}
        filterable={filterable}
        activeFilters={tab.filtersApplied ?? 0}
        onShowAllColumns={showAllColumns}
      />
      {filterable && tab.view === "data" && tab.filtersOpen && (
        <FilterBar
          columns={filterColumns}
          filters={tab.filters ?? []}
          error={filterError}
          showProblems={showProblems}
          onChange={setFilters}
          onApply={() => void runTableQuery(tab.filters ?? [], tab.sort ?? null)}
          onClear={() => void runTableQuery([], tab.sort ?? null)}
        />
      )}

      {tab.view !== "data" && tab.table ? (
        <div className="min-h-0 flex-1">
          {tab.view === "structure" ? (
            <StructureView tab={tab} />
          ) : tab.view === "ddl" ? (
            <DdlView tab={tab} />
          ) : (
            <StorageView tab={tab} />
          )}
        </div>
      ) : (
        <Group orientation="vertical" className="min-h-0 flex-1">
          <Panel defaultSize="34%" minSize={80}>
            <div className="h-full overflow-hidden">
              <SqlEditor
                ref={editor}
                value={tab.sql}
                onChange={(sql) => updateTab(tab.id, { sql })}
                onRun={() => execute()}
                engine={engine}
                schema={completion}
                defaultSchema={defaultSchema}
              />
            </div>
          </Panel>
          <Separator className="h-px" />
          <Panel minSize={120}>
            <ResultsPanel
              tab={tab}
              filter={filter}
              setFilter={setFilter}
              editable={edit.editable ? edit.columns : EMPTY}
              keyColumns={keyColumns}
              readonlyReason={edit.editable ? null : edit.reason}
              pending={pending}
              onEdit={(row, col, value) => setEdit(tab.id, row, col, value)}
              onSave={saveChanges}
              onDiscard={() => discard(tab.id)}
              onRefresh={rerun}
              tableActions={
                filterable
                  ? {
                      sort: tab.sort ?? null,
                      columns: tableColumnNames,
                      onSort: sortBy,
                      onFilterValue: filterByValue,
                      hidden: tab.hiddenColumns ?? [],
                      onHide: hideColumn,
                      onShowAll: showAllColumns,
                    }
                  : undefined
              }
              foreignKeys={fkActions}
            />
          </Panel>
        </Group>
      )}
      {fkPanel && (
        <FkPopover
          anchor={fkPanel.anchor}
          target={fkPanel.target}
          row={fkPanel.row}
          onClose={closeFkPanel}
          onOpenQuery={
            fkPanel.sql
              ? () => {
                  const sql = fkPanel.sql;
                  closeFkPanel();
                  if (sql) useWorkspace.getState().openQuery(tab.connectionId, tab.database, sql, { run: true });
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
