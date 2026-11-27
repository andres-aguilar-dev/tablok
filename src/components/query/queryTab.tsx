import { useCallback, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useDetails } from "../../api/queries";
import { t } from "../../i18n";
import { buildChanges, editability, editTarget } from "../../lib/editing";
import { ENGINES } from "../../lib/engines";
import { categoryOfType, isActiveFilter, type TableFilter, whereClause } from "../../lib/filters";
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

  // Filter bar of table tabs: needs the table's columns (and its key, for the default ORDER BY)
  const table = tab.table;
  const filterColumns = useMemo(() => details.data?.columns.map((column) => column.name) ?? [], [details.data]);
  const filterable = Boolean(table && details.data);
  const setFilters = useCallback((filters: TableFilter[]) => updateTab(tab.id, { filters }), [updateTab, tab.id]);
  const runFiltered = async (filters: TableFilter[]) => {
    if (!table || !details.data || !(await confirmDiscard())) return;
    const columns = details.data.columns;
    const category = (name: string) =>
      tab.result?.columns.find((column) => column.name === name)?.category ??
      categoryOfType(columns.find((column) => column.name === name)?.dataType ?? "");
    const where = whereClause(filters, engine, category);
    const sql = defaultTableQuery(engine, table.schema, table.name, details.data, where);
    setFilter("");
    updateTab(tab.id, { sql, filters, filtersApplied: filters.filter(isActiveFilter).length });
    // Like the Data / Structure switch: browsing a table doesn't go to the history
    void run(tab.id, { sql });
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
          onChange={setFilters}
          onApply={() => void runFiltered(tab.filters ?? [])}
          onClear={() => void runFiltered([])}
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
            />
          </Panel>
        </Group>
      )}
    </div>
  );
}
