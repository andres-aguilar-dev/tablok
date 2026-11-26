import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DataEditor, {
  CompactSelection,
  GridCellKind,
  type DrawCellCallback,
  type DrawHeaderCallback,
  type GridCell,
  type GridColumn,
  type GridSelection,
  type Item,
  type Theme,
} from "@glideapps/glide-data-grid";
import "@glideapps/glide-data-grid/dist/index.css";
import { ClipboardCopy, Copy, Eraser, Undo2 } from "lucide-react";

import type { Cell, QueryResult } from "../lib/api";
import type { Edits } from "../lib/workspace";
import { openContextMenu } from "./ContextMenu";

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';

const theme: Partial<Theme> = {
  accentColor: "#2f7cf6",
  accentFg: "#ffffff",
  accentLight: "rgba(47, 124, 246, 0.16)",
  textDark: "#dfe3ea",
  textMedium: "#9aa3b1",
  textLight: "#5d6574",
  textBubble: "#dfe3ea",
  bgIconHeader: "#5d6574",
  fgIconHeader: "#0d1117",
  textHeader: "#e4e8ef",
  textHeaderSelected: "#ffffff",
  bgCell: "#0f1319",
  bgCellMedium: "#141922",
  bgHeader: "#141922",
  bgHeaderHasFocus: "#1a202b",
  bgHeaderHovered: "#1a202b",
  bgBubble: "#1c2230",
  bgBubbleSelected: "#24406b",
  bgSearchResult: "rgba(245, 158, 11, 0.25)",
  borderColor: "#1f2631",
  horizontalBorderColor: "#1a2029",
  headerBottomBorderColor: "#2a3240",
  drilldownBorder: "#2a3240",
  linkColor: "#7fb0ff",
  cellHorizontalPadding: 10,
  cellVerticalPadding: 4,
  headerFontStyle: "600 13px",
  baseFontStyle: "13px",
  markerFontStyle: "11.5px",
  fontFamily: FONT,
  editorFontSize: "13px",
  lineHeight: 1.4,
  roundingRadius: 4,
};

const EMPTY_SELECTION: GridSelection = { columns: CompactSelection.empty(), rows: CompactSelection.empty() };

const EDITED_BG = "rgba(245, 158, 11, 0.16)";

// Key icon (lucide key-round) for primary key columns
const KEY_ICON = new Path2D(
  "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
);

/** What the custom cell drawing needs to know about each cell */
type CellMeta = { kind: "null" | "bool"; value: Cell };
const cellMeta = new WeakMap<object, CellMeta>();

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
}) {
  const [widths, setWidths] = useState<Record<number, number>>({});
  useEffect(() => {
    setWidths({});
  }, [result.columns]);

  // Rows visible under the search filter (indexes into result.rows)
  const visibleRows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return null;
    return result.rows.flatMap((row, index) =>
      row.some((value) => value !== null && value.toLowerCase().includes(needle)) ? [index] : [],
    );
  }, [result.rows, filter]);
  const rowAt = useCallback((visible: number) => visibleRows?.[visible] ?? visible, [visibleRows]);

  // Controlled selection: when the data or filter changes, the selected rows no longer match
  const [selection, setSelection] = useState<GridSelection>(EMPTY_SELECTION);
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

  // ⌘C with whole rows selected (click on the row number): values separated by spaces.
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
        themeOverride: edited ? { bgCell: EDITED_BG } : undefined,
      };
      if (value === null) cellMeta.set(cell, { kind: "null", value });
      else if (column.category === "bool") cellMeta.set(cell, { kind: "bool", value });
      return cell;
    },
    [rowAt, valueAt, result.columns, editable],
  );

  const drawCell = useCallback<DrawCellCallback>((args, drawContent) => {
    const meta = cellMeta.get(args.cell);
    if (!meta) return drawContent();
    const { ctx, rect, theme: t } = args;
    const y = rect.y + rect.height / 2;
    // Glide reuses the font and color across cells: the context must be restored as it was
    ctx.save();
    if (meta.kind === "null") {
      ctx.font = `italic 12px ${FONT}`;
      ctx.fillStyle = "#5d6574";
      ctx.textBaseline = "middle";
      ctx.fillText("NULL", rect.x + t.cellHorizontalPadding, y);
      ctx.restore();
      return;
    }
    // Booleans as a colored label
    const on = meta.value === "true";
    const label = meta.value ?? "";
    ctx.font = `500 11.5px ${FONT}`;
    const width = ctx.measureText(label).width + 14;
    const x = rect.x + t.cellHorizontalPadding;
    ctx.fillStyle = on ? "rgba(47, 124, 246, 0.9)" : "rgba(255, 255, 255, 0.1)";
    ctx.beginPath();
    ctx.roundRect(x, y - 9, width, 18, 4);
    ctx.fill();
    ctx.fillStyle = on ? "#ffffff" : "#aab2bf";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + 7, y + 0.5);
    ctx.restore();
  }, []);

  const drawHeader = useCallback<DrawHeaderCallback>(
    (args) => {
      const { ctx, rect, columnIndex, isSelected, isHovered, theme: t } = args;
      const column = result.columns[columnIndex];
      if (!column) return;
      ctx.fillStyle = isSelected ? "#1a2a44" : isHovered ? t.bgHeaderHovered : t.bgHeader;
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

      let x = rect.x + 10;
      const top = rect.y + rect.height / 2 - 8;
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.width - 4, rect.height);
      ctx.clip();
      if (keyColumns.has(columnIndex)) {
        ctx.save();
        ctx.translate(x, top - 5);
        ctx.scale(0.55, 0.55);
        ctx.strokeStyle = "#f5b84c";
        ctx.lineWidth = 2.4;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke(KEY_ICON);
        ctx.beginPath();
        ctx.arc(16.5, 7.5, 0.6, 0, Math.PI * 2);
        ctx.fillStyle = "#f5b84c";
        ctx.fill();
        ctx.restore();
        x += 17;
      }
      ctx.textBaseline = "middle";
      ctx.font = `600 13px ${FONT}`;
      ctx.fillStyle = isSelected ? "#ffffff" : t.textHeader;
      ctx.fillText(column.name, x, top);
      ctx.font = `11.5px ${FONT}`;
      ctx.fillStyle = "#6b7383";
      ctx.fillText(column.typeName || " ", rect.x + 10, top + 17);
      ctx.restore();
    },
    [result.columns, keyColumns],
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
    ([col, visible]: Item, event: { preventDefault: () => void; bounds: { x: number; y: number }; localEventX: number; localEventY: number }) => {
      event.preventDefault();
      const row = rowAt(visible);
      const { value, edited } = valueAt(row, col);
      const canEdit = editable.has(col);
      const rowValues = result.rows[row].map((_, c) => valueAt(row, c).value);
      openContextMenu({ clientX: event.bounds.x + event.localEventX, clientY: event.bounds.y + event.localEventY }, [
        { label: "Copy value", icon: <Copy size={14} />, onSelect: () => navigator.clipboard.writeText(value ?? "NULL") },
        {
          label: "Copy row (JSON)",
          icon: <ClipboardCopy size={14} />,
          onSelect: () =>
            navigator.clipboard.writeText(
              JSON.stringify(Object.fromEntries(result.columns.map((c, i) => [c.name, rowValues[i]])), null, 2),
            ),
        },
        "separator",
        { label: "Set to NULL", icon: <Eraser size={14} />, disabled: !canEdit || value === null, onSelect: () => onEdit(row, col, result.rows[row][col] === null ? undefined : null) },
        { label: "Revert change", icon: <Undo2 size={14} />, disabled: !edited, onSelect: () => onEdit(row, col, undefined) },
      ]);
    },
    [rowAt, valueAt, editable, result, onEdit],
  );

  return (
    <div ref={container} className="h-full w-full">
      <DataEditor
        className="tablok-grid"
        theme={theme}
        columns={columns}
        rows={visibleRows?.length ?? result.rows.length}
        getCellContent={getCellContent}
        drawCell={drawCell}
        drawHeader={drawHeader}
        onCellEdited={onCellEdited}
        onCellContextMenu={onCellContextMenu}
        onColumnResize={(_, width, index) => setWidths((current) => ({ ...current, [index]: width }))}
        getCellsForSelection
        gridSelection={selection}
        onGridSelectionChange={setSelection}
        onDelete={() => false}
        onPaste={false}
        rowMarkers={{ kind: "clickable-number", startIndex, width: Math.max(44, String(startIndex + result.rows.length).length * 8 + 22) }}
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
