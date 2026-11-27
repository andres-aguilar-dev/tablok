import { Plus, X } from "lucide-react";
import { useEffect } from "react";

import { useT } from "../../i18n";
import { FILTER_OPS, type FilterOp, newFilter, type TableFilter } from "../../lib/filters";
import { Button } from "../ui/button";
import { IconButton } from "../ui/iconButton";
import { Input } from "../ui/input";
import { Select } from "../ui/select";

/**
 * Filter rows of a table tab (`column operator value`, joined with AND). Apply rewrites the tab's
 * query with the WHERE and runs it on the server; Clear goes back to the default query.
 */
export function FilterBar({
  columns,
  filters,
  onChange,
  onApply,
  onClear,
}: {
  columns: string[];
  filters: TableFilter[];
  onChange: (filters: TableFilter[]) => void;
  onApply: () => void;
  onClear: () => void;
}) {
  const t = useT();
  // Opened empty: start with one row on the first column
  useEffect(() => {
    if (filters.length === 0 && columns.length) onChange([newFilter(columns[0])]);
  }, [filters.length, columns, onChange]);

  const update = (id: string, patch: Partial<TableFilter>) =>
    onChange(filters.map((filter) => (filter.id === id ? { ...filter, ...patch } : filter)));
  const remove = (id: string) => onChange(filters.filter((filter) => filter.id !== id));
  const columnOptions = columns.map((column) => ({ value: column, label: column }));
  const opOptions = FILTER_OPS.map((op) => ({ value: op.value, label: t(op.label) }));

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-line bg-surface/40 px-3 py-2">
      {filters.map((filter, index) => {
        const valueless = FILTER_OPS.find((op) => op.value === filter.op)?.valueless;
        return (
          <div key={filter.id} className="flex items-center gap-1.5">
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
              <Input
                value={filter.value}
                placeholder={filter.op === "in" ? t("query.filterInPlaceholder") : t("query.filterValue")}
                onChange={(event) => update(filter.id, { value: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onApply();
                }}
                className="flex-1 font-mono text-xs"
              />
            )}
            <IconButton label={t("query.filterRemove")} onClick={() => remove(filter.id)}>
              <X size={14} />
            </IconButton>
          </div>
        );
      })}
      <div className="flex items-center gap-1.5 pl-11">
        <Button
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => onChange([...filters, newFilter(columns[0] ?? "")])}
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
