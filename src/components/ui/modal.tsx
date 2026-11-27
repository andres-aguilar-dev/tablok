import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { useT } from "../../i18n";
import { IconButton } from "./iconButton";

/** Open modals, oldest first: Escape only closes the topmost one (e.g. a confirmation over a dialog) */
const stack: object[] = [];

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
  const t = useT();
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const me = {};
    stack.push(me);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && stack[stack.length - 1] === me) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(me), 1);
    };
  }, []);

  // On the body: a modal opened from inside another one isn't clipped by it
  return createPortal(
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
          <IconButton label={t("common.close")} onClick={onClose} className="-mr-1.5">
            <X size={16} />
          </IconButton>
        </div>
        <div className="scroll-thin max-h-[calc(90vh-7rem)] overflow-y-auto p-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
