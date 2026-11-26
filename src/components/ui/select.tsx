import { Check, ChevronsUpDown } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type SelectOption<T extends string | number> = { value: T; label: string; hint?: string };

/**
 * Custom dropdown (the native `<select>` renders with macOS styling). The list is mounted on the
 * body with fixed positioning so a scrolling modal doesn't clip it.
 */
export function Select<T extends string | number>({
  value,
  options,
  onChange,
  className = "",
  menuWidth,
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  /** Minimum list width (defaults to the button's width) */
  menuWidth?: number;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<{ left: number; top: number; width: number; above: boolean } | null>(null);
  const selected = options.find((option) => option.value === value);

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const rect = button.current.getBoundingClientRect();
    const height = Math.min(options.length * 34 + 10, 280);
    const above = rect.bottom + height + 8 > window.innerHeight && rect.top > height + 8;
    setPosition({
      left: rect.left,
      top: above ? rect.top - height - 4 : rect.bottom + 4,
      width: Math.max(rect.width, menuWidth ?? 0),
      above,
    });
  }, [open, options.length, menuWidth]);

  const show = () => {
    setActive(
      Math.max(
        0,
        options.findIndex((option) => option.value === value),
      ),
    );
    setOpen(true);
  };
  const choose = (index: number) => {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
    button.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        show();
      }
      return;
    }
    if (event.key === "ArrowDown") setActive((i) => Math.min(i + 1, options.length - 1));
    else if (event.key === "ArrowUp") setActive((i) => Math.max(i - 1, 0));
    else if (event.key === "Enter" || event.key === " ") choose(active);
    else if (event.key === "Escape" || event.key === "Tab") {
      // Keep Escape from also closing the modal
      event.stopPropagation();
      setOpen(false);
      if (event.key === "Tab") return;
    } else return;
    event.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        className={`flex h-8 items-center gap-2 rounded-md border bg-surface pr-2 pl-2.5 text-left text-[13px] text-fg outline-none transition-colors ${
          open ? "border-accent" : "border-line-strong hover:border-muted/40 focus-visible:border-accent"
        } ${className}`}
      >
        <span className="min-w-0 flex-1 truncate">{selected?.label ?? ""}</span>
        <ChevronsUpDown size={14} className="shrink-0 text-faint" />
      </button>
      {open &&
        position &&
        createPortal(
          <div
            className="fixed inset-0 z-[80]"
            onMouseDown={(event) => {
              event.stopPropagation();
              setOpen(false);
            }}
          >
            <div
              role="listbox"
              style={{ left: position.left, top: position.top, minWidth: position.width }}
              className="scroll-thin absolute max-h-[280px] overflow-y-auto rounded-lg border border-line-strong bg-raised p-1 shadow-xl shadow-shade/50"
              onMouseDown={(event) => event.stopPropagation()}
            >
              {options.map((option, index) => {
                const isSelected = option.value === value;
                return (
                  <div
                    key={String(option.value)}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(index)}
                    className={`flex min-h-8 items-center gap-2 rounded-md py-1.5 pr-3 pl-2 text-[13px] ${
                      index === active ? "bg-accent text-accent-fg" : "text-fg"
                    }`}
                  >
                    <span className="flex w-4 shrink-0 justify-center">{isSelected && <Check size={14} />}</span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{option.label}</span>
                      {option.hint && (
                        <span className={`text-[11px] ${index === active ? "text-accent-fg/75" : "text-faint"}`}>
                          {option.hint}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
