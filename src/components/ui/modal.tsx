import { X } from "lucide-react";
import { type ReactNode, useEffect } from "react";

import { IconButton } from "./iconButton";

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 460,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop/55 backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        style={{ width }}
        className="max-h-[90vh] overflow-hidden rounded-xl border border-line-strong bg-panel shadow-2xl shadow-shade/60"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <div className="text-sm font-semibold">{title}</div>
          <IconButton label="Close" onClick={onClose} className="-mr-1.5">
            <X size={16} />
          </IconButton>
        </div>
        <div className="scroll-thin max-h-[calc(90vh-7rem)] overflow-y-auto p-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}
