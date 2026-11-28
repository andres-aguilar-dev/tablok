import { KeyRound, Link2 } from "lucide-react";
import { memo } from "react";

import { BOX, type PlacedTable } from "../../lib/diagram";

const ICON_SIZE = 12;

/**
 * A table of the diagram: its name on the accent header, then a row per column with its type. Kept
 * cheap to paint (no blurred shadow, no rounded clipping): a big schema has thousands of rows.
 */
export const TableBox = memo(function TableBox({ table }: { table: PlacedTable }) {
  return (
    // An outline, not a border: a border would push the rows off the lines' anchors
    <div
      className="absolute rounded-lg bg-raised outline-1 outline-line-strong"
      style={{ left: table.x, top: table.y, width: table.width, height: table.height, fontSize: BOX.fontSize }}
    >
      <div
        className="truncate rounded-t-lg bg-accent text-center font-semibold text-accent-fg"
        style={{ height: BOX.headerHeight, lineHeight: `${BOX.headerHeight}px`, paddingInline: BOX.paddingX }}
        title={table.name}
      >
        {table.name}
      </div>
      {table.columns.map((column) => (
        <div
          key={column.name}
          className="flex items-center border-t border-line group-data-[detail=low]:invisible"
          style={{ height: BOX.rowHeight, paddingInline: BOX.paddingX }}
        >
          <span className="flex shrink-0 items-center" style={{ width: BOX.iconWidth }}>
            {column.isPrimaryKey ? (
              <KeyRound size={ICON_SIZE} className="text-key" />
            ) : (
              column.isForeignKey && <Link2 size={ICON_SIZE} className="text-faint" />
            )}
          </span>
          <span
            className={`min-w-0 flex-auto truncate ${column.isPrimaryKey ? "font-semibold text-fg" : "text-fg/90"}`}
          >
            {column.name}
          </span>
          <span className="min-w-0 truncate text-faint" style={{ marginLeft: BOX.gap }}>
            {column.dataType}
          </span>
        </div>
      ))}
    </div>
  );
});
