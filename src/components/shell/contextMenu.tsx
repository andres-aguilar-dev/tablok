import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";

export type MenuItem =
  | {
      label: string;
      icon?: ReactNode;
      /** Shown at the right end of the item (e.g. a tag) */
      trailing?: ReactNode;
      onSelect: () => void;
      danger?: boolean;
      disabled?: boolean;
    }
  | "separator";

type MenuState = { menu: { x: number; y: number; items: MenuItem[] } | null };

const useMenu = create<MenuState>(() => ({ menu: null }));

export function openContextMenu(
  event: { clientX: number; clientY: number; preventDefault?: () => void },
  items: MenuItem[],
) {
  event.preventDefault?.();
  useMenu.setState({ menu: { x: event.clientX, y: event.clientY, items } });
}

function close() {
  useMenu.setState({ menu: null });
}

/** Gap kept between the menu and the window edges */
const EDGE = 8;

export function ContextMenuHost() {
  const menu = useMenu((s) => s.menu);
  const box = useRef<HTMLDivElement>(null);
  // Where the menu is drawn: the requested point, moved in once its real size is known
  // (for this menu only: a new one is measured again)
  const [placed, setPlaced] = useState<{ menu: MenuState["menu"]; left: number; top: number } | null>(null);
  const position = placed && placed.menu === menu ? placed : null;

  useLayoutEffect(() => {
    if (!menu || !box.current) return;
    const { width, height } = box.current.getBoundingClientRect();
    setPlaced({
      menu,
      left: Math.max(EDGE, Math.min(menu.x, window.innerWidth - width - EDGE)),
      top: Math.max(EDGE, Math.min(menu.y, window.innerHeight - height - EDGE)),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  if (!menu) return null;

  return (
    <div
      className="fixed inset-0 z-[60]"
      onMouseDown={close}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div
        ref={box}
        // Measured at the top-left corner (so its width isn't squeezed by the window edge) while
        // hidden, then shown where it fits
        style={{
          left: position?.left ?? 0,
          top: position?.top ?? 0,
          maxWidth: `calc(100vw - ${EDGE * 2}px)`,
          maxHeight: `calc(100vh - ${EDGE * 2}px)`,
          visibility: position ? "visible" : "hidden",
        }}
        className="scroll-thin absolute min-w-52 overflow-y-auto rounded-lg border border-line-strong bg-raised p-1 shadow-xl shadow-shade/50"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {menu.items.map((item, index) =>
          item === "separator" ? (
            <div key={index} className="my-1 h-px bg-line" />
          ) : (
            <button
              key={index}
              type="button"
              disabled={item.disabled}
              onClick={() => {
                close();
                item.onSelect();
              }}
              className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] disabled:opacity-40 ${
                item.danger ? "text-danger-fg hover:bg-danger/15" : "text-fg hover:bg-accent hover:text-accent-fg"
              }`}
            >
              <span className="flex w-4 justify-center opacity-80">{item.icon}</span>
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.trailing && <span className="ml-3 flex shrink-0">{item.trailing}</span>}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
