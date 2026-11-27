import { Check } from "lucide-react";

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

/**
 * Checkbox as a selectable card: a square check inside a bordered box, with the accent border
 * and tint when checked (like the engine buttons). A real checkbox underneath, for the keyboard
 */
export function CheckboxCard({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <label
      className={`flex min-h-11 w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13px] transition-colors has-focus-visible:ring-2 has-focus-visible:ring-accent/40 ${
        checked ? "border-accent bg-accent/10 text-fg" : "border-line-strong text-muted hover:bg-hover"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="sr-only"
      />
      <span
        className={`flex size-4 shrink-0 items-center justify-center rounded border transition-colors ${
          checked ? "border-accent bg-accent text-accent-fg" : "border-line-strong"
        }`}
      >
        {checked && <Check size={11} strokeWidth={3.5} />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{label}</span>
        {hint && <span className="text-[11px] text-faint">{hint}</span>}
      </span>
    </label>
  );
}
