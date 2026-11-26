import type { DrawCellCallback, DrawHeaderCallback, Theme } from "@glideapps/glide-data-grid";

import type { Cell, ResultColumn } from "../../api/api";

// Glide paints cells and headers on a canvas: theme and custom drawing live here, outside React

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';

export const theme: Partial<Theme> = {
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

export const EDITED_BG = "rgba(245, 158, 11, 0.16)";

// Key icon (lucide key-round) for primary key columns
const KEY_ICON = new Path2D(
  "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
);

/** What the custom cell drawing needs to know about each cell */
type CellMeta = { kind: "null" | "bool"; value: Cell };
export const cellMeta = new WeakMap<object, CellMeta>();

/** Custom cell drawing: NULL in italics and booleans as a colored label; everything else uses the default */
export const drawCell: DrawCellCallback = (args, drawContent) => {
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
};

/** Column header: key icon for primary key columns, column name and its type underneath */
export function drawColumnHeader(args: Parameters<DrawHeaderCallback>[0], column: ResultColumn, isKey: boolean) {
  const { ctx, rect, isSelected, isHovered, theme: t } = args;
  ctx.fillStyle = isSelected ? "#1a2a44" : isHovered ? t.bgHeaderHovered : t.bgHeader;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

  let x = rect.x + 10;
  const top = rect.y + rect.height / 2 - 8;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width - 4, rect.height);
  ctx.clip();
  if (isKey) {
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
}
