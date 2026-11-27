import type { ButtonHTMLAttributes } from "react";

import { useTooltip } from "./tooltip";

/** Square icon button; `label` is its accessible name and the tooltip shown on hover */
export function IconButton({
  label,
  className = "",
  active = false,
  onMouseEnter,
  onMouseLeave,
  onMouseDown,
  onBlur,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  const { handlers, tooltip } = useTooltip(label);
  // 32px unless `className` sets its own size or width / height (both in the class list would leave it to the CSS order)
  const size = /(^|\s)(size|w|h)-/.test(className) ? "" : "size-8";
  return (
    <>
      <button
        type="button"
        aria-label={label}
        className={`inline-flex ${size} shrink-0 items-center justify-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-35 ${
          active ? "bg-hover text-fg" : "text-muted hover:bg-hover hover:text-fg"
        } ${className}`}
        onMouseEnter={(event) => {
          handlers.onMouseEnter(event);
          onMouseEnter?.(event);
        }}
        onMouseLeave={(event) => {
          handlers.onMouseLeave();
          onMouseLeave?.(event);
        }}
        onMouseDown={(event) => {
          handlers.onMouseDown();
          onMouseDown?.(event);
        }}
        onBlur={(event) => {
          handlers.onBlur();
          onBlur?.(event);
        }}
        {...props}
      />
      {tooltip}
    </>
  );
}
