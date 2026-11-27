import type { DrawCellCallback, DrawHeaderCallback, Theme } from "@glideapps/glide-data-grid";

import type { Cell, ResultColumn } from "../../api/api";
import { toHex, withAlpha } from "../../lib/color";

// Glide paints cells and headers on a canvas: theme and custom drawing live here, outside React

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", "Segoe UI", sans-serif';

/** Theme colors the grid uses (CSS variables from styles.css), as `#rrggbb` */
const TOKENS = {
  accent: "--accent",
  accentFg: "--accent-fg",
  accentText: "--accent-text",
  fg: "--fg",
  muted: "--muted",
  faint: "--faint",
  surface: "--surface",
  hover: "--hover",
  line: "--line",
  lineStrong: "--line-strong",
  selected: "--selected",
  selectedFg: "--selected-fg",
  selection: "--selection",
  warn: "--warn",
  key: "--key",
  gridBg: "--grid-bg",
  gridHeader: "--grid-header",
  gridHeaderHover: "--grid-header-hover",
  gridRowLine: "--grid-row-line",
  gridType: "--grid-type",
  gridBoolOff: "--grid-bool-off",
} as const;

export type GridColors = Record<keyof typeof TOKENS, string>;

/**
 * Reads the current theme colors from the document. Glide's color parser only understands hex and
 * rgb(a), so each variable (which may be a `color-mix()`) is resolved by the browser and painted on a
 * 1×1 canvas to get plain `#rrggbb`.
 */
function readGridColors(): GridColors {
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.append(probe);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const colors = {} as GridColors;
  for (const [key, variable] of Object.entries(TOKENS) as [keyof GridColors, string][]) {
    probe.style.color = `var(${variable})`;
    const css = getComputedStyle(probe).color;
    if (!ctx) {
      colors[key] = css;
      continue;
    }
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    colors[key] = toHex({ r, g, b });
  }
  probe.remove();
  return colors;
}

export type GridStyle = { theme: Partial<Theme>; colors: GridColors; editedBg: string };

function buildGridStyle(c: GridColors): GridStyle {
  return {
    colors: c,
    editedBg: withAlpha(c.warn, 0.16),
    theme: {
      accentColor: c.accent,
      accentFg: c.accentFg,
      accentLight: withAlpha(c.accent, 0.16),
      textDark: c.fg,
      textMedium: c.muted,
      textLight: c.faint,
      textBubble: c.fg,
      bgIconHeader: c.faint,
      fgIconHeader: c.surface,
      textHeader: c.fg,
      textHeaderSelected: c.selectedFg,
      bgCell: c.gridBg,
      bgCellMedium: c.gridHeader,
      bgHeader: c.gridHeader,
      bgHeaderHasFocus: c.gridHeaderHover,
      bgHeaderHovered: c.gridHeaderHover,
      bgBubble: c.hover,
      bgBubbleSelected: c.selection,
      bgSearchResult: withAlpha(c.warn, 0.25),
      borderColor: c.line,
      horizontalBorderColor: c.gridRowLine,
      headerBottomBorderColor: c.lineStrong,
      drilldownBorder: c.lineStrong,
      linkColor: c.accentText,
      cellHorizontalPadding: 10,
      cellVerticalPadding: 4,
      headerFontStyle: "600 13px",
      baseFontStyle: "13px",
      markerFontStyle: "11.5px",
      fontFamily: FONT,
      editorFontSize: "13px",
      lineHeight: 1.4,
      roundingRadius: 4,
    },
  };
}

const styles = new Map<string, GridStyle>();

/**
 * Grid theme for the current theme and accent color (already applied to the document by
 * src/lib/appearance.ts); both only serve as the cache key.
 */
export function getGridStyle(themeName: string, accent: string): GridStyle {
  const key = `${themeName}|${accent}`;
  let style = styles.get(key);
  if (!style) {
    style = buildGridStyle(readGridColors());
    styles.set(key, style);
  }
  return style;
}

// Key icon (lucide key-round) for primary key columns
const KEY_ICON = new Path2D(
  "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
);

/** What the custom cell drawing needs to know about each cell */
type CellMeta = { kind: "null" | "bool"; value: Cell };
export const cellMeta = new WeakMap<object, CellMeta>();

/** Custom cell drawing: NULL in italics and booleans as a colored label; everything else uses the default */
export const createDrawCell =
  (colors: GridColors): DrawCellCallback =>
  (args, drawContent) => {
    const meta = cellMeta.get(args.cell);
    if (!meta) return drawContent();
    const { ctx, rect, theme: t } = args;
    const y = rect.y + rect.height / 2;
    // Glide reuses the font and color across cells: the context must be restored as it was
    ctx.save();
    if (meta.kind === "null") {
      ctx.font = `italic 12px ${FONT}`;
      ctx.fillStyle = colors.faint;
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
    ctx.fillStyle = on ? withAlpha(colors.accent, 0.9) : withAlpha(colors.fg, 0.1);
    ctx.beginPath();
    ctx.roundRect(x, y - 9, width, 18, 4);
    ctx.fill();
    ctx.fillStyle = on ? colors.accentFg : colors.gridBoolOff;
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + 7, y + 0.5);
    ctx.restore();
  };

/** Column header: key icon for primary key columns, column name and its type underneath */
export function drawColumnHeader(
  args: Parameters<DrawHeaderCallback>[0],
  column: ResultColumn,
  isKey: boolean,
  colors: GridColors,
  /** The table is sorted by this column: an arrow at the right */
  sort: { descending: boolean } | null = null,
) {
  const { ctx, rect, isSelected, isHovered, theme: t } = args;
  ctx.fillStyle = isSelected ? colors.selected : isHovered ? t.bgHeaderHovered : t.bgHeader;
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
    ctx.strokeStyle = colors.key;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke(KEY_ICON);
    ctx.beginPath();
    ctx.arc(16.5, 7.5, 0.6, 0, Math.PI * 2);
    ctx.fillStyle = colors.key;
    ctx.fill();
    ctx.restore();
    x += 17;
  }
  ctx.textBaseline = "middle";
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = isSelected ? colors.selectedFg : t.textHeader;
  ctx.fillText(column.name, x, top);
  ctx.font = `11.5px ${FONT}`;
  ctx.fillStyle = colors.gridType;
  ctx.fillText(column.typeName || " ", rect.x + 10, top + 17);
  if (sort) {
    // ▲ / ▼ in the accent color, vertically centered
    const cx = rect.x + rect.width - 16;
    const cy = rect.y + rect.height / 2;
    ctx.fillStyle = colors.accent;
    ctx.beginPath();
    if (sort.descending) {
      ctx.moveTo(cx - 4, cy - 2);
      ctx.lineTo(cx + 4, cy - 2);
      ctx.lineTo(cx, cy + 3);
    } else {
      ctx.moveTo(cx - 4, cy + 2);
      ctx.lineTo(cx + 4, cy + 2);
      ctx.lineTo(cx, cy - 3);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
