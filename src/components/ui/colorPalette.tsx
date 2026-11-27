import { useT } from "../../i18n";
import { normalizeHex } from "../../lib/color";
import { TAG_PRESETS } from "../../lib/library";

// Custom color button: a color wheel (same as the accent picker in Settings)
const COLOR_WHEEL =
  "conic-gradient(hsl(0 85% 60%), hsl(60 85% 55%), hsl(120 65% 45%), hsl(180 75% 45%), hsl(240 80% 62%), hsl(300 75% 58%), hsl(360 85% 60%))";

/** Round color swatch button classes (selected = ring in the accent color) */
export const swatch = (selected: boolean) =>
  `relative size-[18px] shrink-0 rounded-full ring-offset-2 ring-offset-panel transition-shadow ${
    selected ? "ring-2 ring-accent" : "hover:ring-2 hover:ring-line-strong"
  }`;

/** Preset color swatches plus a custom color picker (tags and folders) */
export function ColorPalette({
  color,
  onChange,
  className = "",
}: {
  color: string;
  onChange: (color: string) => void;
  className?: string;
}) {
  const t = useT();
  const isCustom = !TAG_PRESETS.some((preset) => preset === color);
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      {TAG_PRESETS.map((preset) => (
        <button
          key={preset}
          type="button"
          title={preset}
          aria-label={preset}
          aria-pressed={color === preset}
          onClick={() => onChange(preset)}
          className={swatch(color === preset)}
          style={{ backgroundColor: preset }}
        />
      ))}
      <label
        title={t("shell.customColor")}
        className={`${swatch(isCustom)} flex items-center justify-center`}
        style={{ background: COLOR_WHEEL }}
      >
        {isCustom && <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />}
        <input
          type="color"
          aria-label={t("shell.customColor")}
          value={color}
          onChange={(event) => {
            const value = normalizeHex(event.target.value);
            if (value) onChange(value);
          }}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}
