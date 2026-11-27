import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const DELAY_MS = 450;
const GAP = 6;
const MARGIN = 8;

/**
 * Small styled tooltip shown after a short hover (instead of the slow native `title`). It renders in a
 * portal with fixed positioning, so panels with `overflow: hidden` don't clip it, and stays inside the window.
 */
export function useTooltip(label: ReactNode) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setAnchor(null);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const handlers = {
    onMouseEnter: (event: React.MouseEvent<HTMLElement>) => {
      const target = event.currentTarget;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setAnchor(target.getBoundingClientRect()), DELAY_MS);
    },
    onMouseLeave: hide,
    onMouseDown: hide,
    onBlur: hide,
  };

  const tooltip = anchor && label ? createPortal(<TooltipBubble anchor={anchor} label={label} />, document.body) : null;
  return { handlers, tooltip };
}

function TooltipBubble({ anchor, label }: { anchor: DOMRect; label: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: -9999, top: -9999 });

  useLayoutEffect(() => {
    const bubble = ref.current?.getBoundingClientRect();
    if (!bubble) return;
    const below = anchor.bottom + GAP;
    const top = below + bubble.height + MARGIN > window.innerHeight ? anchor.top - GAP - bubble.height : below;
    const centered = anchor.left + anchor.width / 2 - bubble.width / 2;
    const left = Math.min(Math.max(MARGIN, centered), window.innerWidth - bubble.width - MARGIN);
    setPosition({ left, top });
  }, [anchor]);

  return (
    <div
      ref={ref}
      role="tooltip"
      style={position}
      className="pointer-events-none fixed z-[10000] rounded-md border border-line-strong bg-raised px-2 py-1 text-xs whitespace-nowrap text-fg shadow-lg shadow-shade/40"
    >
      {label}
    </div>
  );
}
