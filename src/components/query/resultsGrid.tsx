import DataEditor, {
  CompactSelection,
  type DrawHeaderCallback,
  type GridCell,
  GridCellKind,
  type GridColumn,
  type GridSelection,
  type Item,
} from "@glideapps/glide-data-grid";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@glideapps/glide-data-grid/dist/index.css";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ClipboardCopy,
  Columns3,
  Copy,
  Eraser,
  EyeOff,
  Filter,
  FilterX,
  Undo2,
} from "lucide-react";

import type { Cell, QueryResult } from "../../api/api";
import { useT } from "../../i18n";
import { useResolvedTheme } from "../../lib/appearance";
import type { Edits } from "../../lib/editing";
import type { TableSort } from "../../lib/sql";
import { useSettings } from "../../stores/settings";
import { openContextMenu } from "../shell/contextMenu";
import { cellMeta, createDrawCell, drawColumnHeader, getGridStyle } from "./gridDrawing";

/** What a table tab's grid can do besides editing: sort by a column, filter by a cell's value */
export type TableActions = {
  sort: TableSort | null;
  /** Columns of the table (only those can be sorted or filtered on) */
  columns: Set<string>;
  onSort: (column: string, descending?: boolean) => void;
  onFilterValue: (column: string, value: Cell, exclude: boolean) => void;
  /** Columns removed from the query (header menu), and putting them back */
  hidden: string[];
  onHide: (column: string) => void;
  onShowAll: () => void;
};

/** Foreign key cells: opening the row they point to when clicked */
export type ForeignKeyActions = {
  isForeignKey: (col: number) => boolean;
  onOpen: (col: number, row: number, cell: { x: number; y: number; width: number; height: number }) => void;
  /** The grid scrolled: the open panel no longer sits next to its cell */
  onScroll: () => void;
};

/** json and binary columns have no order (Postgres: "could not identify an ordering operator") */
const isSortable = (category: string) => category !== "json" && category !== "binary";

const EMPTY_SELECTION: GridSelection = { columns: CompactSelection.empty(), rows: CompactSelection.empty() };

function autoWidth(result: QueryResult, index: number): number {
  const column = result.columns[index];
  let longest = Math.max(column.name.length * 7.8 + 30, column.typeName.length * 6.6 + 24);
  for (const row of result.rows.slice(0, 80)) {
    const value = row[index];
    if (value !== null) longest = Math.max(longest, Math.min(value.length, 60) * 7.2 + 24);
  }
  return Math.round(Math.min(Math.max(longest, 72), 380));
}

export function ResultsGrid({
  result,
  edits,
  editable,
  keyColumns,
  filter,
  startIndex,
  onEdit,
  tableActions,
  foreignKeys,
}: {
  result: QueryResult;
  edits: Edits;
  /** Editable columns (empty: read-only) */
  editable: Set<number>;
  keyColumns: Set<number>;
  filter: string;
  startIndex: number;
  /** `undefined` reverts the cell to its original value */
  onEdit: (row: number, col: number, value: Cell | undefined) => void;
  tableActions?: TableActions;
  foreignKeys?: ForeignKeyActions;
}) {
  // Colors follow the theme and accent color; Glide repaints when the theme or callbacks change
  const t = useT();
  const themeName = useResolvedTheme((s) => s.theme);
  const accent = useSettings((s) => s.accent);
  const grid = useMemo(() => getGridStyle(themeName, accent), [themeName, accent]);
  const drawCell = useMemo(() => createDrawCell(grid.colors), [grid]);

  const [widths, setWidths] = useState<Record<number, number>>({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset column widths when the columns change
  useEffect(() => {
    setWidths({});
  }, [result.columns]);

  // Rows visible under the search filter (indexes into result.rows)
  const visibleRows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return null;
    return result.rows.flatMap((row, index) =>
      row.some((value) => value?.toLowerCase().includes(needle)) ? [index] : [],
    );
  }, [result.rows, filter]);
  const rowAt = useCallback((visible: number) => visibleRows?.[visible] ?? visible, [visibleRows]);

  // Controlled selection: when the data or filter changes, the selected rows no longer match
  const [selection, setSelection] = useState<GridSelection>(EMPTY_SELECTION);
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear the selection when the data or filter changes
  useEffect(() => {
    setSelection(EMPTY_SELECTION);
  }, [result, visibleRows]);

  const columns = useMemo<GridColumn[]>(
    () =>
      result.columns.map((column, index) => ({
        id: `${index}`,
        title: column.name,
        width: widths[index] ?? autoWidth(result, index),
      })),
    [result, widths],
  );

  const valueAt = useCallback(
    (row: number, col: number): { value: Cell; edited: boolean } => {
      const edit = edits[row]?.[col];
      if (edit !== undefined) return { value: edit, edited: true };
      return { value: result.rows[row]?.[col] ?? null, edited: false };
    },
    [edits, result.rows],
  );

  // ⌘C (Ctrl+C) with whole rows selected (click on the row number): values separated by spaces.
  // Intercepted in the capture phase to run before Glide's own copy, which separates them with tabs.
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (selection.current || selection.rows.length === 0) return;
      if (!container.current?.contains(document.activeElement)) return;
      const text = selection.rows
        .toArray()
        .map((visible) => {
          const row = rowAt(visible);
          return result.columns.map((_, col) => valueAt(row, col).value ?? "NULL").join(" ");
        })
        .join("\n");
      event.clipboardData?.setData("text/plain", text);
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("copy", onCopy, true);
    return () => window.removeEventListener("copy", onCopy, true);
  }, [selection, rowAt, valueAt, result.columns]);

  const getCellContent = useCallback(
    ([col, visible]: Item): GridCell => {
      const row = rowAt(visible);
      const { value, edited } = valueAt(row, col);
      const column = result.columns[col];
      const cell: GridCell = {
        kind: GridCellKind.Text,
        data: value ?? "",
        displayData: value === null ? "NULL" : value.length > 500 ? `${value.slice(0, 500)}…` : value,
        copyData: value ?? "NULL",
        allowOverlay: true,
        readonly: !editable.has(col),
        themeOverride: edited ? { bgCell: grid.editedBg } : undefined,
      };
      // A foreign key value links to its row: accent text and the hand cursor
      // (not while edited: the link follows the saved value)
      if (value !== null && !edited && foreignKeys?.isForeignKey(col)) {
        Object.assign(cell, {
          cursor: "pointer",
          themeOverride: { ...cell.themeOverride, textDark: grid.colors.accentText },
        });
      }
      if (value === null) cellMeta.set(cell, { kind: "null", value });
      else if (column.category === "bool") cellMeta.set(cell, { kind: "bool", value });
      return cell;
    },
    [rowAt, valueAt, result.columns, editable, grid, foreignKeys],
  );

  const drawHeader = useCallback<DrawHeaderCallback>(
    (args) => {
      const column = result.columns[args.columnIndex];
      if (!column) return;
      const sort = tableActions?.sort?.column === column.name ? tableActions.sort : null;
      drawColumnHeader(args, column, keyColumns.has(args.columnIndex), grid.colors, sort);
    },
    [result.columns, keyColumns, grid, tableActions?.sort],
  );

  const onCellEdited = useCallback(
    ([col, visible]: Item, newValue: GridCell) => {
      if (newValue.kind !== GridCellKind.Text) return;
      const row = rowAt(visible);
      const original = result.rows[row]?.[col] ?? null;
      const value = newValue.data;
      // Editing a NULL and leaving it empty is not a change
      const unchanged = value === original || (original === null && value === "");
      onEdit(row, col, unchanged ? undefined : value);
    },
    [rowAt, result.rows, onEdit],
  );

  const onCellContextMenu = useCallback(
    (
      [col, visible]: Item,
      event: { preventDefault: () => void; bounds: { x: number; y: number }; localEventX: number; localEventY: number },
    ) => {
      event.preventDefault();
      const row = rowAt(visible);
      const { value, edited } = valueAt(row, col);
      const canEdit = editable.has(col);
      const rowValues = result.rows[row].map((_, c) => valueAt(row, c).value);
      const column = result.columns[col];
      // Filtering uses the value from the database, not an unsaved edit; binary values can't be typed back
      const original = result.rows[row][col];
      const actions = tableActions?.columns.has(column.name) && column.category !== "binary" ? tableActions : null;
      const preview = original === null ? "NULL" : original.length > 24 ? `${original.slice(0, 24)}…` : original;
      const filterItems = actions
        ? ([
            {
              label: t("query.filterByValue", { value: preview }),
              icon: <Filter size={14} />,
              onSelect: () => actions.onFilterValue(column.name, original, false),
            },
            {
              label: t("query.filterExcludeValue", { value: preview }),
              icon: <FilterX size={14} />,
              onSelect: () => actions.onFilterValue(column.name, original, true),
            },
            "separator",
          ] as const)
        : [];
      openContextMenu({ clientX: event.bounds.x + event.localEventX, clientY: event.bounds.y + event.localEventY }, [
        ...filterItems,
        {
          label: t("query.copyValue"),
          icon: <Copy size={14} />,
          onSelect: () => navigator.clipboard.writeText(value ?? "NULL"),
        },
        {
          label: t("query.copyRowJson"),
          icon: <ClipboardCopy size={14} />,
          onSelect: () =>
            navigator.clipboard.writeText(
              JSON.stringify(Object.fromEntries(result.columns.map((c, i) => [c.name, rowValues[i]])), null, 2),
            ),
        },
        "separator",
        {
          label: t("query.setNull"),
          icon: <Eraser size={14} />,
          disabled: !canEdit || value === null,
          onSelect: () => onEdit(row, col, result.rows[row][col] === null ? undefined : null),
        },
        {
          label: t("query.revertChange"),
          icon: <Undo2 size={14} />,
          disabled: !edited,
          onSelect: () => onEdit(row, col, undefined),
        },
      ]);
    },
    [rowAt, valueAt, editable, result, onEdit, t, tableActions],
  );

  // A single click on a foreign key cell opens its row, a moment later so a double click (editing) can cancel it
  const fkTimer = useRef<number | undefined>(undefined);
  // A new result (or other key columns) drops a pending open
  // biome-ignore lint/correctness/useExhaustiveDependencies: cleared when these change
  useEffect(() => () => window.clearTimeout(fkTimer.current), [result, foreignKeys]);
  const onCellClicked = useCallback(
    (
      [col, visible]: Item,
      event: {
        bounds: { x: number; y: number; width: number; height: number };
        button: number;
        shiftKey: boolean;
        metaKey: boolean;
        ctrlKey: boolean;
      },
    ) => {
      window.clearTimeout(fkTimer.current);
      // Plain left clicks only: shift / ⌘ / Ctrl clicks extend a selection
      if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey) return;
      const row = rowAt(visible);
      if (!foreignKeys?.isForeignKey(col) || result.rows[row]?.[col] == null || edits[row]?.[col] !== undefined) return;
      const { x, y, width, height } = event.bounds;
      fkTimer.current = window.setTimeout(() => foreignKeys.onOpen(col, row, { x, y, width, height }), 220);
    },
    [foreignKeys, rowAt, result.rows, edits],
  );

  /** Header menu of a table tab: sort, or remove the column from the query (or put them all back) */
  const onHeaderContextMenu = useCallback(
    (col: number, event: { preventDefault: () => void; bounds: { x: number; y: number; height: number } }) => {
      event.preventDefault();
      const name = result.columns[col]?.name;
      if (!name || !tableActions?.columns.has(name)) return;
      const actions = tableActions;
      const sortable = isSortable(result.columns[col].category);
      const shown = result.columns.filter((column) => actions.columns.has(column.name)).length;
      openContextMenu({ clientX: event.bounds.x, clientY: event.bounds.y + event.bounds.height }, [
        {
          label: t("query.sortAscending"),
          icon: <ArrowUpNarrowWide size={14} />,
          disabled: !sortable,
          onSelect: () => actions.onSort(name, false),
        },
        {
          label: t("query.sortDescending"),
          icon: <ArrowDownWideNarrow size={14} />,
          disabled: !sortable,
          onSelect: () => actions.onSort(name, true),
        },
        "separator",
        {
          label: t("query.removeColumn", { column: name }),
          icon: <EyeOff size={14} />,
          // The query needs at least one column
          disabled: shown <= 1,
          onSelect: () => actions.onHide(name),
        },
        ...(actions.hidden.length
          ? [
              {
                label: t("query.showAllColumns", { count: actions.hidden.length }),
                icon: <Columns3 size={14} />,
                onSelect: actions.onShowAll,
              },
            ]
          : []),
      ]);
    },
    [result.columns, tableActions, t],
  );

  return (
    <div ref={container} className="h-full w-full">
      <DataEditor
        className="tablok-grid"
        theme={grid.theme}
        columns={columns}
        rows={visibleRows?.length ?? result.rows.length}
        getCellContent={getCellContent}
        drawCell={drawCell}
        drawHeader={drawHeader}
        onCellEdited={onCellEdited}
        onCellContextMenu={onCellContextMenu}
        onCellClicked={onCellClicked}
        onCellActivated={() => window.clearTimeout(fkTimer.current)}
        // Editing takes a double click (a single click on a key cell opens the row it points to)
        cellActivationBehavior="double-click"
        onVisibleRegionChanged={() => foreignKeys?.onScroll()}
        onHeaderContextMenu={onHeaderContextMenu}
        onHeaderClicked={(col) => {
          const column = result.columns[col];
          if (column && isSortable(column.category) && tableActions?.columns.has(column.name))
            tableActions.onSort(column.name);
        }}
        onColumnResize={(_, width, index) => setWidths((current) => ({ ...current, [index]: width }))}
        getCellsForSelection
        gridSelection={selection}
        onGridSelectionChange={setSelection}
        onDelete={() => false}
        onPaste={false}
        rowMarkers={{
          kind: "clickable-number",
          startIndex,
          width: Math.max(44, String(startIndex + result.rows.length).length * 8 + 22),
        }}
        headerHeight={46}
        rowHeight={32}
        smoothScrollX
        smoothScrollY
        width="100%"
        height="100%"
        maxColumnAutoWidth={380}
        maxColumnWidth={900}
        minColumnWidth={60}
      />
    </div>
  );
}
