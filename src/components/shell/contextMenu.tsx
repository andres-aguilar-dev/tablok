import { type ReactNode, useEffect } from "react";
import { create } from "zustand";

export type MenuItem =
  | { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean }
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

export function ContextMenuHost() {
  const menu = useMenu((s) => s.menu);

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
  // Keep the menu inside the window
  const x = Math.min(menu.x, window.innerWidth - 220);
  const y = Math.min(menu.y, window.innerHeight - menu.items.length * 30 - 12);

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
        style={{ left: x, top: y }}
        className="absolute min-w-52 rounded-lg border border-line-strong bg-raised p-1 shadow-xl shadow-shade/50"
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
              {item.label}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
