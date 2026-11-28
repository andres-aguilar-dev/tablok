import { Ellipsis, KeyRound, Link2 } from "lucide-react";
import { memo } from "react";

import { useT } from "../../i18n";
import { readableTextOn } from "../../lib/color";
import { BOX, type PlacedTable } from "../../lib/diagram";

const ICON_SIZE = 12;
/** The ⋯ button sits this far inside the header's room for it */
const MENU_INSET = 2;

/**
 * A table of the diagram: its name on the header (accent color, or the one chosen), then a row per
 * column with its type. Dragged by the canvas (`data-table`); a click on the header (`data-header`)
 * selects it. Kept cheap to paint (no blurred shadow, no rounded clipping): a big schema has
 * thousands of rows.
 */
export const TableBox = memo(function TableBox({
  table,
  selected,
  onMenu,
}: {
  table: PlacedTable;
  selected: boolean;
  /** The ⋯ button, at its position on screen */
  onMenu: (name: string, anchor: DOMRect) => void;
}) {
  const t = useT();
  const header = table.color ? { backgroundColor: table.color, color: readableTextOn(table.color) } : undefined;
  return (
    // An outline, not a border: a border would push the rows off the lines' anchors
    <div
      data-table={table.name}
      className={`group/table absolute cursor-grab rounded-lg bg-raised active:cursor-grabbing ${
        selected ? "outline-2 outline-accent" : "outline-1 outline-line-strong"
      }`}
      style={{ left: table.x, top: table.y, width: table.width, height: table.height, fontSize: BOX.fontSize }}
    >
      <div
        data-header
        className={`relative truncate rounded-t-lg text-center font-semibold ${header ? "" : "bg-accent text-accent-fg"}`}
        style={{
          ...header,
          height: BOX.headerHeight,
          lineHeight: `${BOX.headerHeight}px`,
          paddingInline: BOX.menuSize,
        }}
        title={table.name}
      >
        <button
          type="button"
          data-no-drag
          aria-label={t("diagram.tableMenu")}
          onClick={(event) => onMenu(table.name, event.currentTarget.getBoundingClientRect())}
          className="absolute top-1/2 flex -translate-y-1/2 items-center justify-center rounded opacity-50 group-hover/table:opacity-100 hover:bg-black/15"
          style={{ left: MENU_INSET, width: BOX.menuSize - MENU_INSET, height: BOX.menuSize - MENU_INSET }}
        >
          <Ellipsis size={ICON_SIZE} />
        </button>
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
