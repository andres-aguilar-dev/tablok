import { memo, useId } from "react";

import { LINE, type Link, linePath, MARK_LENGTH, MARKS } from "../../lib/diagram";

/** How a set of lines looks: normal, highlighted (the selected table's), or following a dragged table */
export type LineTone = "normal" | "accent" | "preview";

const TONES: Record<LineTone, string> = {
  normal: "text-muted",
  accent: "text-accent",
  preview: "text-muted opacity-60",
};

/**
 * Foreign key lines in crow's foot notation: three prongs on the key's side (many rows), two bars on
 * the referenced side (exactly one row), both pointing at their table. One SVG per tone, so moving
 * one table or selecting another only redraws the lines that change.
 */
export const LinkLines = memo(function LinkLines({ links, tone }: { links: Link[]; tone: LineTone }) {
  // Without React's punctuation, which `url(#…)` doesn't take everywhere
  const id = `links${useId().replace(/\W/g, "")}`;
  const [many, one] = [`${id}-many`, `${id}-one`];
  const marker = (markerId: string, path: string) => (
    <marker
      id={markerId}
      viewBox={`0 0 ${MARK_LENGTH} ${LINE.markHeight}`}
      refX={MARK_LENGTH}
      refY={LINE.markHeight / 2}
      markerWidth={MARK_LENGTH}
      markerHeight={LINE.markHeight}
      markerUnits="userSpaceOnUse"
      orient="auto-start-reverse"
    >
      <path d={path} fill="none" stroke="currentColor" strokeWidth={LINE.width} />
    </marker>
  );
  if (!links.length) return null;
  return (
    // No size of its own: it draws over the whole canvas (`overflow-visible`), wherever the tables are
    <svg aria-hidden="true" className={`pointer-events-none absolute top-0 left-0 overflow-visible ${TONES[tone]}`}>
      <defs>
        {marker(many, MARKS.many)}
        {marker(one, MARKS.one)}
      </defs>
      {links.map(({ id: key, points }) => (
        <path
          key={key}
          d={linePath(points)}
          fill="none"
          stroke="currentColor"
          strokeWidth={LINE.width}
          markerStart={`url(#${many})`}
          markerEnd={`url(#${one})`}
        />
      ))}
    </svg>
  );
});
