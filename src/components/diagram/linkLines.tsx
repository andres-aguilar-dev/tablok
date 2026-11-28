import { memo, useId } from "react";

import { type Link, MARK_LENGTH, roundedPath } from "../../lib/diagram";

const LINE_WIDTH = 1.5;
const CORNER_RADIUS = 8;
/** Height of the end marks (their length comes from the layout, which leaves room for them) */
const MARK_HEIGHT = 12;

/**
 * The foreign keys' lines, in crow's foot notation: three prongs on the key's side (many rows) and
 * two bars on the referenced side (exactly one row). Both marks point at their table.
 */
export const LinkLines = memo(function LinkLines({
  links,
  width,
  height,
}: {
  links: Link[];
  width: number;
  height: number;
}) {
  // Without React's punctuation, which `url(#…)` doesn't take everywhere
  const id = `links${useId().replace(/\W/g, "")}`;
  const [many, one] = [`${id}-many`, `${id}-one`];
  const [length, span] = [MARK_LENGTH, MARK_HEIGHT];
  const middle = span / 2;
  // Each mark is drawn pointing right, its tip (x = length) on the table's edge
  const marker = (markerId: string, path: string) => (
    <marker
      id={markerId}
      viewBox={`0 0 ${length} ${span}`}
      refX={length}
      refY={middle}
      markerWidth={length}
      markerHeight={span}
      markerUnits="userSpaceOnUse"
      orient="auto-start-reverse"
    >
      <path d={path} fill="none" stroke="currentColor" strokeWidth={LINE_WIDTH} />
    </marker>
  );

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 overflow-visible text-muted"
      width={width}
      height={height}
    >
      <defs>
        {marker(many, `M 0 ${middle} L ${length} 0 M 0 ${middle} L ${length} ${span} M 0 ${middle} H ${length}`)}
        {marker(one, `M ${length / 3} 0 V ${span} M ${(2 * length) / 3} 0 V ${span} M 0 ${middle} H ${length}`)}
      </defs>
      {links.map(({ key, points }) => (
        <path
          key={`${key.table}.${key.columns.join(",")}>${key.refTable}`}
          d={roundedPath(points, CORNER_RADIUS, MARK_LENGTH)}
          fill="none"
          stroke="currentColor"
          strokeWidth={LINE_WIDTH}
          markerStart={`url(#${many})`}
          markerEnd={`url(#${one})`}
        />
      ))}
    </svg>
  );
});
