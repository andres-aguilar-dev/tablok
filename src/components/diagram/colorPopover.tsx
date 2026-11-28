import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { ColorPalette } from "../ui/colorPalette";

/** Gap between the button it opens from and the popover, and kept from the window's edge */
const GAP = 6;
const WIDTH = 224;

/** The palette of a table's header color, floating under the button it was opened from */
export function ColorPopover({
  anchor,
  color,
  onChange,
  onClose,
}: {
  anchor: DOMRect;
  color: string;
  onChange: (color: string) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    const onDown = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={box}
      className="fixed z-[70] rounded-lg border border-line-strong bg-raised p-3 shadow-xl shadow-shade/50"
      style={{ width: WIDTH, left: Math.min(anchor.left, window.innerWidth - WIDTH - GAP), top: anchor.bottom + GAP }}
    >
      <ColorPalette color={color} onChange={onChange} />
    </div>,
    document.body,
  );
}
