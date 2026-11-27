import { useCallback, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import type { Cell } from "../../api/api";
import { useDetails } from "../../api/queries";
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
import type { TableSort } from "../../lib/sql";
import { confirmDialog } from "../../stores/feedback";
import { saveTabQuery } from "../../stores/savedQueries";
import { defaultTableQuery } from "../../stores/settings";
import { editCount, type Tab, useWorkspace } from "../../stores/workspace";
import { FilterBar } from "./filterBar";
import { QueryToolbar } from "./queryToolbar";
import { ResultsPanel } from "./resultsPanel";
import { SqlEditor, type SqlEditorHandle } from "./sqlEditor";
import { StructureView } from "./structureView";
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
  const edit = useMemo(
    () => editability(tab.result, engine, target, details.data, connection?.readOnly ?? false),
    [tab.result, engine, target, details.data, connection?.readOnly],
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
  const filterable = Boolean(table && details.data);
  const filterColumns = useMemo<FilterColumn[]>(
    () =>
      details.data?.columns.map((column) => ({
        name: column.name,
        category:
          tab.result?.columns.find((result) => result.name === column.name)?.category ??
          categoryOfType(column.dataType),
        temporal: temporalKind(column.dataType),
      })) ?? [],
    [details.data, tab.result?.columns],
  );
  const setFilters = useCallback((filters: TableFilter[]) => updateTab(tab.id, { filters }), [updateTab, tab.id]);
  // Values that don't fit their column are marked once an Apply finds one; the server's error if it fails anyway
  const [showProblems, setShowProblems] = useState(false);
  const [filterError, setFilterError] = useState<string | null>(null);

  /** Rewrites the table query with these filters and sort, and runs it */
  const runTableQuery = async (filters: TableFilter[], sort: TableSort | null) => {
    if (!table || !details.data) return;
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
    const sql = defaultTableQuery(engine, table.schema, table.name, details.data, where, sort);
    setFilter("");
    setShowProblems(false);
    setFilterError(null);
    updateTab(tab.id, { sql, filters, sort, filtersApplied: filters.filter(isActiveFilter).length });
    // Like the Data / Structure switch: browsing a table doesn't go to the history
    await run(tab.id, { sql });
    const after = useWorkspace.getState().tabs.find((t) => t.id === tab.id);
    if (after?.status === "error" && filters.some(isActiveFilter)) {
      setFilterError(after.log[after.log.length - 1]?.text.split("\n")[0] ?? null);
    }
  };

  const tableColumnNames = useMemo(() => new Set(filterColumns.map((column) => column.name)), [filterColumns]);

  /** Grid header click: ascending, then descending, then back to the default order */
  const sortBy = (column: string) => {
    const current = tab.sort?.column === column ? tab.sort : null;
    const next = !current ? { column, descending: false } : !current.descending ? { column, descending: true } : null;
    void runTableQuery(tab.filters ?? [], next);
  };

  /** Cell menu: adds "column = value" (or "<>", or IS [NOT] NULL) to the filters and applies them */
  const filterByValue = (column: string, value: Cell, exclude: boolean) => {
    const op: FilterOp = value === null ? (exclude ? "notNull" : "isNull") : exclude ? "neq" : "eq";
    const filters = [...(tab.filters ?? []).filter(isActiveFilter), { ...newFilter(column), op, value: value ?? "" }];
    updateTab(tab.id, { filtersOpen: true });
    void runTableQuery(filters, tab.sort ?? null);
  };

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

      {tab.view === "structure" && tab.table ? (
        <div className="min-h-0 flex-1">
          <StructureView tab={tab} />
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
                    }
                  : undefined
              }
            />
          </Panel>
        </Group>
      )}
    </div>
  );
}
