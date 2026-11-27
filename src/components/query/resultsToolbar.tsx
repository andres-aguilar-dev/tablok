import { Braces, CircleAlert, Download, FileSpreadsheet, FileText, RefreshCw, Search, Sheet, X } from "lucide-react";
import { useRef } from "react";

import type { ExportFormat } from "../../api/api";
import { currentLocale, useT } from "../../i18n";
import { MAX_ROWS, type Tab } from "../../stores/workspace";
import { openContextMenu } from "../shell/contextMenu";
import { IconButton } from "../ui/iconButton";
import { Spinner } from "../ui/spinner";

/** Row count and status of the last result, search box, export menu and re-run */
export function ResultsToolbar({
  tab,
  filter,
  setFilter,
  exporting,
  exportResult,
  onRefresh,
}: {
  tab: Tab;
  filter: string;
  setFilter: (value: string) => void;
  exporting: boolean;
  exportResult: (format: ExportFormat) => void;
  onRefresh: () => void;
}) {
  const t = useT();
  const result = tab.result;
  const running = tab.status === "running";
  const filterInput = useRef<HTMLInputElement>(null);

  return (
    <div className="flex h-11 shrink-0 items-center gap-3 border-b border-line px-3">
      <Sheet size={16} className="text-accent-text" />
      {result?.kind === "rows" ? (
        <span className="text-[13px]">
          {result.rows.length === 1
            ? t("query.rowsCountOne")
            : t("query.rowsCountOther", { count: result.rows.length.toLocaleString(currentLocale()) })}{" "}
          <span className="text-faint">
            (
            {(result.elapsedMs / 1000).toLocaleString(currentLocale(), {
              minimumFractionDigits: 3,
              maximumFractionDigits: 3,
            })}{" "}
            s)
          </span>
        </span>
      ) : (
        <span className="text-[13px] text-muted">{running ? t("query.running") : t("query.noResults")}</span>
      )}
      {result?.kind === "rows" && result.hasMore && (
        <span className="flex items-center gap-1.5 text-xs text-warn-fg" title={t("query.onlyFirstRowsHint")}>
          <CircleAlert size={13} /> {t("query.onlyFirstRows", { count: MAX_ROWS.toLocaleString(currentLocale()) })}
        </span>
      )}
      {running && <Spinner className="text-accent-text" />}
      <div className="flex-1" />
      {result?.kind === "rows" && (
        <div className="flex h-8 w-60 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2 focus-within:border-accent">
          <Search size={13} className="shrink-0 text-faint" />
          <input
            ref={filterInput}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("query.searchResults")}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-faint"
          />
          {filter && (
            <button
              type="button"
              title={t("query.clear")}
              onClick={() => {
                setFilter("");
                filterInput.current?.focus();
              }}
              className="text-faint hover:text-fg"
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}
      {result?.kind === "rows" && result.columns.length > 0 && (
        <IconButton
          label={t("query.export")}
          aria-haspopup="menu"
          disabled={running || exporting}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            // Right-aligned under the button (the menu is 208px wide)
            openContextMenu({ clientX: rect.right - 208, clientY: rect.bottom + 4 }, [
              { label: "Excel (.xlsx)", icon: <FileSpreadsheet size={14} />, onSelect: () => exportResult("xlsx") },
              { label: "CSV (.csv)", icon: <FileText size={14} />, onSelect: () => exportResult("csv") },
              { label: "JSON (.json)", icon: <Braces size={14} />, onSelect: () => exportResult("json") },
            ]);
          }}
        >
          {exporting ? <Spinner /> : <Download size={15} />}
        </IconButton>
      )}
      <IconButton label={t("query.rerun")} onClick={onRefresh} disabled={running || !tab.executedSql}>
        <RefreshCw size={15} />
      </IconButton>
    </div>
  );
}
