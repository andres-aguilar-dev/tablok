import { CircleAlert, Plus, X } from "lucide-react";
import { useEffect } from "react";

import { useT } from "../../i18n";
import {
  FILTER_OPS,
  type FilterColumn,
  type FilterOp,
  filterProblem,
  newFilter,
  type TableFilter,
} from "../../lib/filters";
import { Button } from "../ui/button";
import { IconButton } from "../ui/iconButton";
import { Input } from "../ui/input";
import { Select } from "../ui/select";
import { TemporalPicker } from "../ui/temporalPicker";

/**
 * Filter rows of a table tab (`column operator value`, joined with AND). Apply rewrites the tab's
 * query with the WHERE and runs it on the server; Clear goes back to the default query.
 */
export function FilterBar({
  columns,
  filters,
  error,
  showProblems,
  onChange,
  onApply,
  onClear,
}: {
  columns: FilterColumn[];
  filters: TableFilter[];
  /** Why the last Apply failed on the server */
  error: string | null;
  /** Mark values that don't fit their column (after an Apply that found some) */
  showProblems: boolean;
  onChange: (filters: TableFilter[]) => void;
  onApply: () => void;
  onClear: () => void;
}) {
  const t = useT();
  // Opened empty: start with one row on the first column
  useEffect(() => {
    if (filters.length === 0 && columns.length) onChange([newFilter(columns[0].name)]);
  }, [filters.length, columns, onChange]);

  const update = (id: string, patch: Partial<TableFilter>) =>
    // Once edited, a row taken from a cell is an ordinary one again (checked, and empty = unused)
    onChange(filters.map((filter) => (filter.id === id ? { ...filter, ...patch, exact: false } : filter)));
  const remove = (id: string) => onChange(filters.filter((filter) => filter.id !== id));
  const columnOptions = columns.map((column) => ({ value: column.name, label: column.name }));
  const opOptions = FILTER_OPS.map((op) => ({ value: op.value, label: t(op.label) }));

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-line bg-surface/40 px-3 py-2">
      {filters.map((filter, index) => {
        const valueless = FILTER_OPS.find((op) => op.value === filter.op)?.valueless;
        const column = columns.find((c) => c.name === filter.column);
        const problem = showProblems ? filterProblem(filter, column) : null;
        // The calendar / clock only for comparisons (not for text matches or lists)
        const temporal =
          column?.temporal && ["eq", "neq", "gt", "gte", "lt", "lte"].includes(filter.op) ? column.temporal : null;
        return (
          <div key={filter.id} className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5">
              <span className="w-10 shrink-0 text-right text-[11px] font-medium text-faint uppercase">
                {index === 0 ? t("query.filterWhere") : t("query.filterAnd")}
              </span>
              <Select
                value={filter.column}
                options={columnOptions}
                onChange={(column) => update(filter.id, { column })}
                className="w-44"
                menuWidth={200}
              />
              <Select<FilterOp>
                value={filter.op}
                options={opOptions}
                onChange={(op) => update(filter.id, { op })}
                className="w-36"
                menuWidth={170}
              />
              {valueless ? (
                <div className="flex-1" />
              ) : (
                <>
                  <Input
                    value={filter.value}
                    placeholder={
                      filter.op === "in"
                        ? t("query.filterInPlaceholder")
                        : temporal === "date"
                          ? "2026-11-27"
                          : temporal === "datetime"
                            ? "2026-11-27 14:30:00"
                            : temporal === "time"
                              ? "14:30:00"
                              : t("query.filterValue")
                    }
                    aria-invalid={problem !== null}
                    onChange={(event) => update(filter.id, { value: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") onApply();
                    }}
                    className={`flex-1 font-mono text-xs ${problem ? "border-danger focus:border-danger" : ""}`}
                  />
                  {temporal && (
                    <TemporalPicker
                      kind={temporal}
                      value={filter.value}
                      onChange={(value) => update(filter.id, { value })}
                    />
                  )}
                </>
              )}
              <IconButton label={t("query.filterRemove")} onClick={() => remove(filter.id)}>
                <X size={14} />
              </IconButton>
            </div>
            {problem && (
              <span className="pl-11 text-[11px] text-danger-fg">{t(problem, { column: filter.column })}</span>
            )}
          </div>
        );
      })}
      {error && (
        <div className="ml-11 flex items-start gap-2 rounded-md bg-danger/10 px-2.5 py-1.5 text-xs text-danger-fg">
          <CircleAlert size={14} className="mt-px shrink-0" />
          <span className="min-w-0 break-words">
            <span className="font-medium">{t("query.filterFailed")}</span> {error}
          </span>
        </div>
      )}
      <div className="flex items-center gap-1.5 pl-11">
        <Button
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => onChange([...filters, newFilter(columns[0]?.name ?? "")])}
        >
          <Plus size={13} /> {t("query.filterAdd")}
        </Button>
        <div className="flex-1" />
        <Button variant="ghost" className="h-7 px-2 text-xs" onClick={onClear}>
          {t("query.filterClear")}
        </Button>
        <Button variant="primary" className="h-7 px-3 text-xs" onClick={onApply}>
          {t("query.filterApply")}
        </Button>
      </div>
    </div>
  );
}
