import type { Tag } from "../../api/api";
import { useT } from "../../i18n";
import { withAlpha } from "../../lib/color";
import { tagName } from "../../lib/library";

/** Colored dot of a tag */
export function TagDot({ color, className = "" }: { color: string; className?: string }) {
  return <span className={`size-2 shrink-0 rounded-full ${className}`} style={{ backgroundColor: color }} />;
}

/** Tag name in a pill tinted with its color (readable in both themes: the text keeps the theme color) */
export function TagPill({ tag, className = "" }: { tag: Tag; className?: string }) {
  const name = tagName(tag, useT());
  return (
    <span
      title={name}
      className={`inline-flex h-[18px] max-w-24 items-center gap-1 rounded-full border px-1.5 text-[10.5px] leading-none font-medium text-fg ${className}`}
      style={{ backgroundColor: withAlpha(tag.color, 0.16), borderColor: withAlpha(tag.color, 0.5) }}
    >
      <TagDot color={tag.color} className="size-1.5" />
      <span className="truncate">{name}</span>
    </span>
  );
}
