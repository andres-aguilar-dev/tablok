// Paints the diagram on a <canvas>, every frame from scratch: only what's in view, with as much
// detail as the zoom can show. A canvas keeps the cost per frame down to what's visible, where the
// DOM made the browser raster the whole diagram (thousands of elements) at full size.
import { readableTextOn, withAlpha } from "../../lib/color";
import {
  BOX,
  boxFont,
  GRID_SIZE,
  LINE,
  type Link,
  lineSteps,
  MARK_LENGTH,
  MARK_STROKES,
  type PlacedColumn,
  type PlacedTable,
  type Point,
  RADIUS,
  type Rect,
  rowCenter,
  ZONE_OPACITY,
} from "../../lib/diagram";
import type { SvgTheme } from "../../lib/diagramSvg";

/** Where the canvas looks: the canvas point at the screen's origin, and the zoom */
export type View = { x: number; y: number; scale: number };

/** The theme's colors (the SVG export uses the same ones) */
export type DiagramTheme = SvgTheme & { dots: string };

/** Lines, built once per layout and selection as single paths: one stroke draws each set */
export type LinePaths = { normal: Path2D; accent: Path2D; preview: Path2D | null };

export type Scene = {
  tables: PlacedTable[];
  zones: Rect[];
  lines: LinePaths;
  selected: string | null;
  /** The table under the pointer: it shows its ⋯ button */
  hovered: string | null;
  theme: DiagramTheme;
};

/** Below this zoom the columns are too small to read: only the boxes and headers are painted */
const DETAIL_MIN_ZOOM = 0.4;
/** Below this one, not even the table names */
const TITLE_MIN_ZOOM = 0.2;
/** Zoomed out, the dots are spaced twice as far each time they'd get closer than this (screen pixels) */
const MIN_GRID_GAP = 12;
const DOT_RADIUS = 1;
/** Outline width, normal and selected (canvas pixels) */
const OUTLINE = { normal: 1, selected: 2 };
/** Icons: lucide's 24-pixel drawings at this size, with its 2-pixel stroke */
const ICON = { size: 12, viewBox: 24, stroke: 2 };
/** The ⋯ button's dots: radius and spacing, in lucide's 24-pixel drawing of it */
const MENU_DOTS = { radius: 2, spacing: 7 };
const MENU_INSET = 2;
/** Opacity of the lines following a dragged table, and of the ⋯ button of a table not under the pointer */
const PREVIEW_OPACITY = 0.6;
const MENU_IDLE_OPACITY = 0.5;
const ELLIPSIS = "…";

/** lucide's key-round and link-2 icons */
const KEY_ICON =
  "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z";
const LINK_ICON = "M9 17H7A5 5 0 0 1 7 7h2 M15 7h2a5 5 0 1 1 0 10h-2 M8 12h8";

/** A CSS variable of the current theme */
const cssColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/** The current theme's colors, read from the page's CSS variables */
export function readTheme(): DiagramTheme {
  const fg = cssColor("fg");
  return {
    background: cssColor("surface"),
    zone: withAlpha(fg, ZONE_OPACITY),
    box: cssColor("raised"),
    border: cssColor("line-strong"),
    separator: cssColor("line"),
    text: fg,
    faint: cssColor("faint"),
    key: cssColor("key"),
    line: cssColor("muted"),
    accent: cssColor("accent"),
    accentText: cssColor("accent-fg"),
    dots: cssColor("line-strong"),
    font: getComputedStyle(document.body).fontFamily,
  };
}

let icons: { key: Path2D; link: Path2D } | null = null;
const iconsOf = () => {
  icons ??= { key: new Path2D(KEY_ICON), link: new Path2D(LINK_ICON) };
  return icons;
};

/** Adds a mark's strokes (drawn pointing right, tip at x = MARK_LENGTH) at `tip`, pointing away from `from` */
function addMark(path: Path2D, strokes: [Point, Point][], tip: Point, from: Point) {
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const [cos, sin] = [(tip.x - from.x) / length, (tip.y - from.y) / length];
  const place = ({ x, y }: Point): [number, number] => {
    const [u, v] = [x - MARK_LENGTH, y - LINE.markHeight / 2];
    return [tip.x + u * cos - v * sin, tip.y + u * sin + v * cos];
  };
  for (const [a, b] of strokes) {
    path.moveTo(...place(a));
    path.lineTo(...place(b));
  }
}

/** One path for all these lines and their crow's foot marks, traced straight into it */
export function linesPath(links: Link[]): Path2D {
  const path = new Path2D();
  for (const { points } of links) {
    if (points.length < 2) continue;
    for (const [i, { to, via }] of lineSteps(points, LINE.cornerRadius, MARK_LENGTH).entries()) {
      if (i === 0) path.moveTo(to.x, to.y);
      else if (via) path.quadraticCurveTo(via.x, via.y, to.x, to.y);
      else path.lineTo(to.x, to.y);
    }
    addMark(path, MARK_STROKES.many, points[0], points[1]);
    addMark(path, MARK_STROKES.one, points[points.length - 1], points[points.length - 2]);
  }
  return path;
}

/** `text` cut with an ellipsis to fit `width` (the font is already set) */
function cut(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let [low, high] = [0, text.length];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (ctx.measureText(text.slice(0, middle) + ELLIPSIS).width <= width) low = middle;
    else high = middle - 1;
  }
  return text.slice(0, low) + ELLIPSIS;
}

const fonts = (family: string) => ({ regular: boxFont(false, family), bold: boxFont(true, family) });

type Texts = { title: string; rows: { name: string; type: string }[] };

/**
 * Each table's texts cut to fit its box, worked out once: by its columns, which a table keeps while
 * it's dragged or recolored (its name and width come with them)
 */
const texts = new WeakMap<PlacedColumn[], Texts>();
function textsOf(ctx: CanvasRenderingContext2D, table: PlacedTable, family: string): Texts {
  const cached = texts.get(table.columns);
  if (cached) return cached;
  const font = fonts(family);
  ctx.font = font.bold;
  const title = cut(ctx, table.name, table.width - 2 * BOX.menuSize);
  const room = table.width - 2 * BOX.paddingX - BOX.iconWidth;
  const rows = table.columns.map((column) => {
    ctx.font = column.isPrimaryKey ? font.bold : font.regular;
    const nameWidth = ctx.measureText(column.name).width;
    ctx.font = font.regular;
    const typeWidth = ctx.measureText(column.dataType).width;
    if (nameWidth + BOX.gap + typeWidth <= room) return { name: column.name, type: column.dataType };
    // Too long: both shrink, each by its share (like the row's flex layout did)
    const share = Math.max(0, room - BOX.gap);
    const nameRoom = (share * nameWidth) / (nameWidth + typeWidth);
    const type = cut(ctx, column.dataType, share - nameRoom);
    ctx.font = column.isPrimaryKey ? font.bold : font.regular;
    return { name: cut(ctx, column.name, nameRoom), type };
  });
  const result = { title, rows };
  texts.set(table.columns, result);
  return result;
}

const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * The dots, as a pattern tile of one spacing in device pixels (rounded: it's stretched back to the
 * exact spacing), made again only when the spacing changes
 */
let dotTile: { key: string; pattern: CanvasPattern | null } | null = null;
function dotPattern(ctx: CanvasRenderingContext2D, gap: number, color: string, ratio: number) {
  const size = Math.max(1, Math.round(gap * ratio));
  const key = `${size}:${color}:${ratio}`;
  if (dotTile?.key !== key) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = size;
    const tileCtx = tile.getContext("2d");
    if (tileCtx) {
      tileCtx.fillStyle = color;
      tileCtx.beginPath();
      tileCtx.arc(size / 2, size / 2, DOT_RADIUS * ratio, 0, 2 * Math.PI);
      tileCtx.fill();
    }
    dotTile = { key, pattern: ctx.createPattern(tile, "repeat") };
  }
  return { pattern: dotTile.pattern, size };
}

function paintTable(ctx: CanvasRenderingContext2D, table: PlacedTable, scene: Scene, view: View) {
  const { x, y, width, height } = table;
  const { theme } = scene;
  const header = table.color ?? theme.accent;
  const headerText = table.color ? readableTextOn(table.color) : theme.accentText;

  ctx.fillStyle = theme.box;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, RADIUS.box);
  ctx.fill();
  ctx.fillStyle = header;
  ctx.beginPath();
  ctx.roundRect(x, y, width, BOX.headerHeight, [RADIUS.box, RADIUS.box, 0, 0]);
  ctx.fill();

  const detail = view.scale >= DETAIL_MIN_ZOOM;
  if (view.scale >= TITLE_MIN_ZOOM) {
    const { title, rows } = textsOf(ctx, table, theme.font);
    const font = fonts(theme.font);
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.font = font.bold;
    ctx.fillStyle = headerText;
    ctx.fillText(title, x + width / 2, y + BOX.headerHeight / 2);
    if (detail) {
      ctx.strokeStyle = theme.separator;
      ctx.lineWidth = OUTLINE.normal;
      ctx.beginPath();
      for (let row = 0; row < rows.length; row++) {
        const top = y + BOX.headerHeight + row * BOX.rowHeight;
        ctx.moveTo(x, top);
        ctx.lineTo(x + width, top);
      }
      ctx.stroke();
      const { key, link } = iconsOf();
      for (const [row, column] of table.columns.entries()) {
        const middle = y + rowCenter(row);
        const icon = column.isPrimaryKey ? key : column.isForeignKey ? link : null;
        if (icon) {
          ctx.save();
          ctx.translate(x + BOX.paddingX, middle - ICON.size / 2);
          ctx.scale(ICON.size / ICON.viewBox, ICON.size / ICON.viewBox);
          ctx.strokeStyle = column.isPrimaryKey ? theme.key : theme.faint;
          ctx.lineWidth = ICON.stroke;
          ctx.lineCap = ctx.lineJoin = "round";
          ctx.stroke(icon);
          ctx.restore();
        }
        ctx.textAlign = "left";
        ctx.font = column.isPrimaryKey ? font.bold : font.regular;
        ctx.fillStyle = theme.text;
        ctx.fillText(rows[row].name, x + BOX.paddingX + BOX.iconWidth, middle);
        ctx.textAlign = "right";
        ctx.font = font.regular;
        ctx.fillStyle = theme.faint;
        ctx.fillText(rows[row].type, x + width - BOX.paddingX, middle);
      }
    }
  }

  // The ⋯ button: faint, and clear on the table under the pointer
  if (view.scale >= TITLE_MIN_ZOOM) {
    const size = BOX.menuSize - MENU_INSET;
    const [left, middle] = [x + MENU_INSET + size / 2, y + BOX.headerHeight / 2];
    const unit = size / ICON.viewBox;
    ctx.fillStyle = headerText;
    ctx.globalAlpha = scene.hovered === table.name ? 1 : MENU_IDLE_OPACITY;
    ctx.beginPath();
    for (const offset of [-1, 0, 1]) {
      const center = left + offset * MENU_DOTS.spacing * unit;
      ctx.moveTo(center, middle);
      ctx.arc(center, middle, MENU_DOTS.radius * unit, 0, 2 * Math.PI);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  const selected = scene.selected === table.name;
  ctx.strokeStyle = selected ? theme.accent : theme.border;
  ctx.lineWidth = selected ? OUTLINE.selected : OUTLINE.normal;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, RADIUS.box);
  ctx.stroke();
}

/**
 * One frame: the dots, then (in canvas coordinates) the zones, the lines, the tables in view and the
 * selected table's lines on top. `size` is the canvas' size in screen pixels, `ratio` the device's
 * pixels per screen pixel.
 */
export function paintDiagram(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  view: View,
  size: { width: number; height: number },
  ratio: number,
) {
  const { theme } = scene;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, size.width, size.height);

  let gap = GRID_SIZE * view.scale;
  while (gap < MIN_GRID_GAP) gap *= 2;
  const dots = dotPattern(ctx, gap, theme.dots, ratio);
  if (dots.pattern) {
    // A dot on every multiple of the spacing from the canvas' origin, wherever the view is
    const shift = (offset: number) => (((offset % gap) + gap) % gap) - gap / 2;
    dots.pattern.setTransform(new DOMMatrix().translate(shift(view.x), shift(view.y)).scale(gap / dots.size));
    ctx.fillStyle = dots.pattern;
    ctx.fillRect(0, 0, size.width, size.height);
  }

  ctx.setTransform(ratio * view.scale, 0, 0, ratio * view.scale, ratio * view.x, ratio * view.y);
  const visible = {
    x: -view.x / view.scale,
    y: -view.y / view.scale,
    width: size.width / view.scale,
    height: size.height / view.scale,
  };

  ctx.fillStyle = theme.zone;
  ctx.beginPath();
  for (const zone of scene.zones)
    if (intersects(zone, visible)) ctx.roundRect(zone.x, zone.y, zone.width, zone.height, RADIUS.zone);
  ctx.fill();

  ctx.lineWidth = LINE.width;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.strokeStyle = theme.line;
  ctx.stroke(scene.lines.normal);
  if (scene.lines.preview) {
    ctx.globalAlpha = PREVIEW_OPACITY;
    ctx.stroke(scene.lines.preview);
    ctx.globalAlpha = 1;
  }

  for (const table of scene.tables) if (intersects(table, visible)) paintTable(ctx, table, scene, view);

  ctx.lineWidth = LINE.width;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.strokeStyle = theme.accent;
  ctx.stroke(scene.lines.accent);
}
