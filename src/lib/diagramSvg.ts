// The diagram as a standalone SVG file: the same boxes, lines and colors as on screen
import { readableTextOn } from "./color";
import {
  BOX,
  boundsOf,
  type DiagramLayout,
  grow,
  LINE,
  linePath,
  MARK_LENGTH,
  MARKS,
  rowCenter,
  zoneAreas,
} from "./diagram";

/** The colors of the current theme, read from the page's CSS variables */
export type SvgTheme = {
  background: string;
  zone: string;
  box: string;
  border: string;
  separator: string;
  text: string;
  faint: string;
  key: string;
  line: string;
  accent: string;
  accentText: string;
  font: string;
};

/** Empty space around the drawing */
const MARGIN = 40;
/** Corner radius of the boxes and the zones (the screen's `rounded-lg` and `rounded-2xl`) */
const RADIUS = { box: 8, zone: 16 };
/** Size of the PK / FK labels before a column's name */
const LABEL_SIZE = 8;
/** Text sits on its row's middle, offset by about a third of its size (no `dominant-baseline` everywhere) */
const BASELINE = 0.35;

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function diagramSvg(layout: DiagramLayout, theme: SvgTheme): string {
  const area = grow(boundsOf(layout.tables, layout.links), MARGIN);
  const text = (x: number, y: number, content: string, attributes: string) =>
    `<text x="${x}" y="${y + BOX.fontSize * BASELINE}" ${attributes}>${xml(content)}</text>`;

  const zones = zoneAreas(layout.tables).map(
    (zone) =>
      `<rect x="${zone.x}" y="${zone.y}" width="${zone.width}" height="${zone.height}" rx="${RADIUS.zone}" fill="${theme.zone}"/>`,
  );

  const marker = (id: string, path: string) =>
    `<marker id="${id}" viewBox="0 0 ${MARK_LENGTH} ${LINE.markHeight}" refX="${MARK_LENGTH}" refY="${LINE.markHeight / 2}" markerWidth="${MARK_LENGTH}" markerHeight="${LINE.markHeight}" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="${path}" fill="none" stroke="${theme.line}" stroke-width="${LINE.width}"/></marker>`;
  const lines = layout.links.map(
    ({ points }) =>
      `<path d="${linePath(points)}" fill="none" stroke="${theme.line}" stroke-width="${LINE.width}" marker-start="url(#many)" marker-end="url(#one)"/>`,
  );

  const tables = layout.tables.map((table, i) => {
    const { x, y, width, height } = table;
    const header = table.color ?? theme.accent;
    const headerText = table.color ? readableTextOn(table.color) : theme.accentText;
    const rows = table.columns.map((column, row) => {
      const middle = y + rowCenter(row);
      const top = y + BOX.headerHeight + row * BOX.rowHeight;
      const label = column.isPrimaryKey ? "PK" : column.isForeignKey ? "FK" : "";
      return [
        `<line x1="${x}" y1="${top}" x2="${x + width}" y2="${top}" stroke="${theme.separator}"/>`,
        label && text(x + BOX.paddingX, middle, label, `font-size="${LABEL_SIZE}" fill="${theme.key}"`),
        text(
          x + BOX.paddingX + BOX.iconWidth,
          middle,
          column.name,
          `fill="${theme.text}"${column.isPrimaryKey ? ' font-weight="600"' : ""}`,
        ),
        text(x + width - BOX.paddingX, middle, column.dataType, `fill="${theme.faint}" text-anchor="end"`),
      ].join("");
    });
    // Clipped to its box, like the ellipsis on screen
    return [
      `<clipPath id="t${i}"><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${RADIUS.box}"/></clipPath>`,
      `<g clip-path="url(#t${i})">`,
      `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${theme.box}"/>`,
      `<rect x="${x}" y="${y}" width="${width}" height="${BOX.headerHeight}" fill="${header}"/>`,
      text(
        x + width / 2,
        y + BOX.headerHeight / 2,
        table.name,
        `fill="${headerText}" font-weight="600" text-anchor="middle"`,
      ),
      ...rows,
      "</g>",
      `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${RADIUS.box}" fill="none" stroke="${theme.border}"/>`,
    ].join("");
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${area.width}" height="${area.height}" viewBox="${area.x} ${area.y} ${area.width} ${area.height}" font-family="${xml(theme.font)}" font-size="${BOX.fontSize}">`,
    `<defs>${marker("many", MARKS.many)}${marker("one", MARKS.one)}</defs>`,
    `<rect x="${area.x}" y="${area.y}" width="${area.width}" height="${area.height}" fill="${theme.background}"/>`,
    ...zones,
    ...lines,
    ...tables,
    "</svg>",
  ].join("\n");
}
