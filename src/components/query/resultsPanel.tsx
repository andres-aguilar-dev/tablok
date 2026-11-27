import { useState } from "react";

import { api, type Cell, type ExportFormat, errorMessage } from "../../api/api";
import { type MessageKey, useT } from "../../i18n";
import { safeFileName, shortcutLabel } from "../../lib/platform";
import { toast } from "../../stores/feedback";
import { type Tab, useWorkspace } from "../../stores/workspace";
import { Empty } from "./empty";
import { Messages } from "./messages";
import { ResultsFooter } from "./resultsFooter";
import { type ForeignKeyActions, ResultsGrid, type TableActions } from "./resultsGrid";
import { ResultsToolbar } from "./resultsToolbar";

const EXPORTED: Record<ExportFormat, MessageKey> = {
  xlsx: "query.exportedExcel",
  csv: "query.exportedCsv",
  json: "query.exportedJson",
};

export function ResultsPanel({
  tab,
  filter,
  setFilter,
  editable,
  keyColumns,
  readonlyReason,
  pending,
  onEdit,
  onSave,
  onDiscard,
  onRefresh,
  tableActions,
  foreignKeys,
}: {
  tab: Tab;
  filter: string;
  setFilter: (value: string) => void;
  editable: Set<number>;
  keyColumns: Set<number>;
  readonlyReason: string | null;
  pending: number;
  onEdit: (row: number, col: number, value: Cell | undefined) => void;
  onSave: () => void;
  onDiscard: () => void;
  onRefresh: () => void;
  /** Table tabs: sorting from the header and filtering from a cell */
  tableActions?: TableActions;
  /** Clicking a foreign key cell opens the row it points to */
  foreignKeys?: ForeignKeyActions;
}) {
  const t = useT();
  const { updateTab } = useWorkspace.getState();
  const result = tab.result;
  const running = tab.status === "running";
  const errors = tab.log.filter((entry) => entry.kind === "error").length;
  const lastIsError = tab.status === "error";
  const [exporting, setExporting] = useState(false);

  /** Exports all fetched rows (ignoring the search filter) to a plain .xlsx, .csv or .json */
  const exportResult = async (format: ExportFormat) => {
    if (result?.kind !== "rows") return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
    setExporting(true);
    try {
      const path = await api.exportResult({
        format,
        fileName: `${safeFileName(tab.table?.name ?? "result")}_${stamp}`,
        columns: result.columns.map((c) => ({ name: c.name, category: c.category })),
        rows: result.rows,
      });
      if (path) toast(t(EXPORTED[format], { path }), "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-panel">
      <div className="flex h-10 shrink-0 items-end gap-1 border-b border-line px-3">
        {(["results", "messages"] as const).map((panel) => (
          <button
            key={panel}
            type="button"
            onClick={() => updateTab(tab.id, { panel })}
            className={`-mb-px flex h-9 items-center gap-1.5 border-b-2 px-3 text-[13px] font-medium transition-colors ${
              tab.panel === panel ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"
            }`}
          >
            {panel === "results" ? t("query.results") : t("query.messages")}
            {panel === "messages" && lastIsError && <span className="size-1.5 rounded-full bg-danger" />}
            {panel === "messages" && !lastIsError && errors === 0 && tab.log.length > 0 && (
              <span className="text-xs text-faint">{tab.log.length}</span>
            )}
          </button>
        ))}
      </div>

      {tab.panel === "messages" ? (
        <Messages tab={tab} />
      ) : (
        <>
          <ResultsToolbar
            tab={tab}
            filter={filter}
            setFilter={setFilter}
            exporting={exporting}
            exportResult={exportResult}
            onRefresh={onRefresh}
          />

          <div className={`relative min-h-0 flex-1 ${running ? "opacity-60" : ""}`}>
            {result?.kind === "rows" ? (
              result.columns.length ? (
                <ResultsGrid
                  result={result}
                  edits={tab.edits}
                  editable={editable}
                  keyColumns={keyColumns}
                  filter={filter}
                  startIndex={1}
                  onEdit={onEdit}
                  tableActions={tableActions}
                  foreignKeys={foreignKeys}
                />
              ) : (
                <Empty text={t("query.noColumns")} />
              )
            ) : (
              !running && (
                <Empty
                  text={
                    tab.status === "idle" ? t("query.runHint", { shortcut: shortcutLabel("Enter") }) : t("query.noRows")
                  }
                />
              )
            )}
          </div>

          <ResultsFooter
            tab={tab}
            editable={editable}
            readonlyReason={readonlyReason}
            pending={pending}
            onSave={onSave}
            onDiscard={onDiscard}
          />
        </>
      )}
    </div>
  );
}
