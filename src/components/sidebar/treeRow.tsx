import { ChevronRight } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { errorMessage } from "../../api/api";
import { Spinner } from "../ui/spinner";

export function TreeRow({
  depth,
  open,
  onToggle,
  onClick,
  onContextMenu,
  onKeyDown,
  ref,
  icon,
  label,
  extra,
  selected = false,
  leaf = false,
  className = "",
}: {
  depth: number;
  open?: boolean;
  onToggle?: () => void;
  onClick?: () => void;
  onContextMenu?: (event: React.MouseEvent) => void;
  /** Makes the row keyboard-focusable */
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  ref?: Ref<HTMLDivElement>;
  icon: ReactNode;
  label: ReactNode;
  extra?: ReactNode;
  selected?: boolean;
  leaf?: boolean;
  className?: string;
}) {
  return (
    <div
      ref={ref}
      role="treeitem"
      aria-expanded={leaf ? undefined : open}
      tabIndex={onKeyDown ? -1 : undefined}
      onClick={onClick ?? onToggle}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      style={{ paddingLeft: depth * 14 + 6 }}
      className={`group flex min-h-7 items-center gap-1.5 rounded-md pr-1.5 outline-none focus:ring-1 focus:ring-inset ${
        selected
          ? "bg-selected text-selected-fg focus:ring-selected-fg/60"
          : "text-fg/90 hover:bg-hover focus:bg-hover focus:ring-accent"
      } ${className}`}
    >
      <span
        className="flex size-4 shrink-0 items-center justify-center text-faint"
        onClick={(event) => {
          if (leaf || !onToggle || !onClick) return;
          event.stopPropagation();
          onToggle();
        }}
      >
        {!leaf && <ChevronRight size={14} className={`transition-transform ${open ? "rotate-90" : ""}`} />}
      </span>
      <span className="flex shrink-0 items-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {extra}
    </div>
  );
}

export function StatusRow({
  depth,
  loading,
  error,
  onRetry,
}: {
  depth: number;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <div style={{ paddingLeft: depth * 14 + 28 }} className="flex h-7 items-center gap-2 text-xs text-faint">
        <Spinner size={12} /> Loading…
      </div>
    );
  }
  if (!error) return null;
  return (
    <div
      style={{ paddingLeft: depth * 14 + 28 }}
      className="py-1 pr-2 text-xs text-danger-fg hover:underline"
      title="Retry"
      onClick={onRetry}
    >
      <span className="line-clamp-3 whitespace-pre-wrap break-words">{errorMessage(error)}</span>
    </div>
  );
}
