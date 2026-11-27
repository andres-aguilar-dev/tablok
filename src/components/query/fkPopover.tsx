import { ArrowRight, CircleAlert, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { Cell, QueryResult } from "../../api/api";
import { useT } from "../../i18n";
import { IconButton } from "../ui/iconButton";
import { Spinner } from "../ui/spinner";

/** Where a cell is on screen, to open next to it */
export type CellRect = { x: number; y: number; width: number; height: number };

/** The row a foreign key points to: loading, found (columns + values), missing or failed */
export type ReferencedRow =
  | { status: "loading" }
  | { status: "found"; result: QueryResult }
  | { status: "missing" }
  | { status: "error"; message: string };

/** Gap between the cell and the panel, so dragging a selection from the cell isn't covered */
const GAP = 14;
const EDGE = 8;

/**
 * Small panel next to a foreign key cell with the row it points to, as `column | value` pairs.
 * Opens to the right of the cell, or to its left when there's no room. It isn't modal: it closes
 * with Escape, its X, or a click anywhere else.
 */
export function FkPopover({
  anchor,
  target,
  row,
  onClose,
}: {
  anchor: CellRect;
  /** `schema.table` it points to */
  target: string;
  row: ReferencedRow;
  onClose: () => void;
}) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  // Measured hidden first; right of the cell if it fits, else left of it, kept inside the window
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-placed when the content (and so its size) changes
  useLayoutEffect(() => {
    if (!panel.current) return;
    const { width, height } = panel.current.getBoundingClientRect();
    const right = anchor.x + anchor.width + GAP;
    const fitsRight = right + width <= window.innerWidth - EDGE;
    const fitsLeft = anchor.x - GAP - width >= EDGE;
    // Neither side fits: the one with more room
    const toRight = fitsRight || (!fitsLeft && window.innerWidth - right > anchor.x - GAP);
    const left = toRight ? Math.min(right, window.innerWidth - width - EDGE) : Math.max(EDGE, anchor.x - GAP - width);
    const top = Math.max(EDGE, Math.min(anchor.y, window.innerHeight - height - EDGE));
    setPosition({ left, top });
  }, [anchor, row.status]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    const onDown = (event: MouseEvent) => {
      if (!panel.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    // Capture: the grid stops some mouse events from bubbling
    window.addEventListener("mousedown", onDown, true);
    // It's placed next to the cell: a resized window moves the cell away
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  const found = row.status === "found" ? row.result : null;
  const values: Cell[] = found?.rows[0] ?? [];

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={t("query.fkTitle", { table: target })}
      style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? "visible" : "hidden" }}
      className="fixed z-[70] flex max-h-[min(420px,calc(100vh-16px))] w-[340px] flex-col overflow-hidden rounded-lg border border-line-strong bg-raised shadow-xl shadow-shade/50"
    >
      <header className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line pr-1 pl-3 text-xs">
        <ArrowRight size={13} className="shrink-0 text-faint" />
        <span className="min-w-0 flex-1 truncate font-medium" title={target}>
          {target}
        </span>
        <IconButton label={t("common.close")} className="size-7" onClick={onClose}>
          <X size={14} />
        </IconButton>
      </header>
      {row.status === "loading" && (
        <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted">
          <Spinner /> {t("query.fkLoading")}
        </div>
      )}
      {row.status === "missing" && <p className="px-3 py-3 text-xs text-muted">{t("query.fkMissing")}</p>}
      {row.status === "error" && (
        <div className="flex items-start gap-2 px-3 py-3 text-xs text-danger-fg">
          <CircleAlert size={14} className="mt-px shrink-0" />
          <span className="min-w-0 break-words">{row.message}</span>
        </div>
      )}
      {found && (
        <div className="scroll-thin min-h-0 overflow-y-auto">
          <table className="w-full table-fixed text-xs select-text">
            <thead className="sticky top-0 bg-raised">
              <tr className="border-b border-line text-left text-[11px] text-muted">
                <th className="w-[42%] px-3 py-1.5 font-medium">{t("query.fkColumn")}</th>
                <th className="px-3 py-1.5 font-medium">{t("query.fkValue")}</th>
              </tr>
            </thead>
            <tbody>
              {found.columns.map((column, index) => {
                const value = values[index] ?? null;
                return (
                  <tr key={`${column.name}-${index}`} className="border-b border-line/60 last:border-0">
                    <td className="truncate px-3 py-1.5 align-top font-medium" title={column.name}>
                      {column.name}
                    </td>
                    <td className="px-3 py-1.5 align-top font-mono break-words">
                      {value === null ? <span className="text-faint italic">NULL</span> : value}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>,
    document.body,
  );
}
