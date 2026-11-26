import type { ButtonHTMLAttributes } from "react";

export function IconButton({
  label,
  className = "",
  active = false,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-35 ${
        active ? "bg-hover text-fg" : "text-muted hover:bg-hover hover:text-fg"
      } ${className}`}
      {...props}
    />
  );
}
