import { Check, ChevronsUpDown, LoaderCircle, X } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const variants: Record<Variant, string> = {
  primary: "bg-accent text-white hover:bg-accent-hover disabled:bg-accent/40 disabled:text-white/50",
  secondary: "bg-raised text-fg border border-line-strong hover:bg-hover disabled:opacity-50",
  ghost: "text-muted hover:text-fg hover:bg-hover disabled:opacity-40",
  danger: "bg-danger/90 text-white hover:bg-danger disabled:opacity-50",
};

export function Button({
  variant = "secondary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors disabled:pointer-events-none ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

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

export function Spinner({ size = 14, className = "" }: { size?: number; className?: string }) {
  return <LoaderCircle size={size} className={`animate-spin ${className}`} />;
}

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      className={`h-8 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[13px] text-fg outline-none placeholder:text-faint focus:border-accent ${className}`}
      {...props}
    />
  );
}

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
          open ? "border-accent" : "border-line-strong hover:border-[#3a4352] focus-visible:border-accent"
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
              className="scroll-thin absolute max-h-[280px] overflow-y-auto rounded-lg border border-line-strong bg-raised p-1 shadow-xl shadow-black/50"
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
                      index === active ? "bg-accent text-white" : "text-fg"
                    }`}
                  >
                    <span className="flex w-4 shrink-0 justify-center">{isSelected && <Check size={14} />}</span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{option.label}</span>
                      {option.hint && (
                        <span className={`text-[11px] ${index === active ? "text-white/75" : "text-faint"}`}>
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

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-faint">{hint}</span>}
    </label>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-fg">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 accent-accent"
      />
      {label}
    </label>
  );
}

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        style={{ width }}
        className="max-h-[90vh] overflow-hidden rounded-xl border border-line-strong bg-panel shadow-2xl shadow-black/60"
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

/** Small colored label (true/false, PK, object type...) */
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "ok" | "accent" | "warn" | "danger";
}) {
  const tones = {
    neutral: "bg-white/6 text-muted",
    ok: "bg-ok/15 text-[#4ade80]",
    accent: "bg-accent/15 text-[#7fb0ff]",
    warn: "bg-warn/15 text-[#fbbf24]",
    danger: "bg-danger/15 text-[#f87171]",
  };
  return (
    <span className={`inline-flex h-5 items-center rounded px-1.5 text-[11px] font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}
