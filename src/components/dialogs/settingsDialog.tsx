import { Check, Minus, Monitor, Moon, Plus, Sun } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { currentLocale, DEFAULT_LANGUAGE, LANGUAGES, type MessageKey, useT } from "../../i18n";
import { normalizeHex } from "../../lib/color";
import { shortcutLabel } from "../../lib/platform";
import type { ThemeName } from "../../lib/theme";
import { ACCENT_PRESETS } from "../../lib/theme";
import {
  canStepZoom,
  onZoomStep,
  type SelectStyle,
  stepZoom,
  type ThemePreference,
  useSettings,
  type ZoomDirection,
  zoomPercent,
} from "../../stores/settings";
import { Button } from "../ui/button";
import { IconButton } from "../ui/iconButton";
import { Modal } from "../ui/modal";
import { Select } from "../ui/select";
import { Switch } from "../ui/switch";

const LIMITS = [50, 100, 200, 500, 1000, 5000];

// Titles and descriptions are message keys: they're translated when rendered
const SELECT_STYLES: { value: SelectStyle; title: MessageKey; description: MessageKey; preview: string }[] = [
  {
    value: "star",
    title: "settings.selectStarTitle",
    description: "settings.selectStarDescription",
    preview: "SELECT *\nFROM public.users",
  },
  {
    value: "columns",
    title: "settings.selectColumnsTitle",
    description: "settings.selectColumnsDescription",
    preview: "SELECT\n  id,\n  name,\n  email\nFROM public.users",
  },
];

const THEMES: { value: ThemePreference; title: MessageKey; icon: typeof Moon }[] = [
  { value: "system", title: "settings.themeSystem", icon: Monitor },
  { value: "dark", title: "settings.themeDark", icon: Moon },
  { value: "light", title: "settings.themeLight", icon: Sun },
];

// Custom color button: a color wheel until a custom color is chosen
const COLOR_WHEEL =
  "conic-gradient(hsl(0 85% 60%), hsl(60 85% 55%), hsl(120 65% 45%), hsl(180 75% 45%), hsl(240 80% 62%), hsl(300 75% 58%), hsl(360 85% 60%))";

/** Selectable card: accent border and tint when selected */
const choiceClass = (selected: boolean) =>
  `rounded-md border text-left transition-colors ${
    selected ? "border-accent bg-accent/10" : "border-line-strong hover:bg-hover"
  }`;

function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-[11px] font-semibold tracking-wide text-muted uppercase">{title}</h3>
      <div className="divide-y divide-line rounded-lg border border-line-strong">{children}</div>
    </section>
  );
}

/** Setting with its label on the left and its control on the right */
function SettingRow({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 px-3 py-2">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="text-xs text-faint">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** Round check mark of the selectable cards */
function CheckMark({ selected }: { selected: boolean }) {
  return (
    <span
      className={`flex size-3.5 shrink-0 items-center justify-center rounded-full border ${
        selected ? "border-accent bg-accent text-accent-fg" : "border-line-strong"
      }`}
    >
      {selected && <Check size={9} strokeWidth={3.5} />}
    </span>
  );
}

/** Miniature window rendered with the given theme's colors ("System" shows dark and light side by side) */
function ThemePreview({ theme }: { theme: ThemePreference }) {
  if (theme === "system") {
    return (
      <div className="relative h-9 overflow-hidden rounded">
        <div className="absolute inset-0">
          <MiniWindow theme="light" />
        </div>
        <div className="absolute inset-0 [clip-path:polygon(0_0,55%_0,45%_100%,0_100%)]">
          <MiniWindow theme="dark" />
        </div>
      </div>
    );
  }
  return <MiniWindow theme={theme} />;
}

function MiniWindow({ theme }: { theme: ThemeName }) {
  return (
    <div data-theme={theme} className="flex h-9 overflow-hidden rounded border border-line bg-app">
      <div className="flex w-1/3 flex-col gap-1 border-r border-line bg-sidebar p-1.5">
        <span className="h-1 w-3/4 rounded-full bg-fg/20" />
        <span className="h-1.5 w-full rounded-sm bg-selected" />
        <span className="h-1 w-2/3 rounded-full bg-fg/20" />
      </div>
      <div className="flex flex-1 flex-col gap-1 bg-surface p-1.5">
        <span className="h-1 w-1/2 rounded-full bg-syntax-keyword/80" />
        <span className="h-1 w-3/4 rounded-full bg-fg/15" />
        <span className="mt-auto h-1.5 w-5 self-end rounded-sm bg-accent" />
      </div>
    </div>
  );
}

function ThemePicker() {
  const theme = useSettings((s) => s.theme);
  const set = useSettings((s) => s.set);
  const t = useT();

  return (
    <div className="flex gap-2">
      {THEMES.map(({ value, title, icon: Icon }) => {
        const selected = theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={selected}
            onClick={() => set({ theme: value })}
            className={`flex w-24 flex-col gap-1.5 p-1 ${choiceClass(selected)}`}
          >
            <ThemePreview theme={value} />
            <span className="flex items-center justify-between gap-1 px-0.5 pb-0.5">
              <span className="flex items-center gap-1 text-xs font-medium">
                <Icon size={12} className="text-muted" /> {t(title)}
              </span>
              <CheckMark selected={selected} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

function AccentPicker() {
  const accent = useSettings((s) => s.accent);
  const set = useSettings((s) => s.set);
  const isCustom = !ACCENT_PRESETS.some((preset) => preset.color === accent);
  const t = useT();
  const swatch = (selected: boolean) =>
    `relative size-[18px] shrink-0 rounded-full ring-offset-2 ring-offset-panel transition-shadow ${
      selected ? "ring-2 ring-accent" : "hover:ring-2 hover:ring-line-strong"
    }`;

  return (
    <div className="flex items-center gap-2">
      {ACCENT_PRESETS.map((preset) => {
        const name = t(preset.nameKey);
        return (
          <button
            key={preset.color}
            type="button"
            title={name}
            aria-label={name}
            aria-pressed={accent === preset.color}
            onClick={() => set({ accent: preset.color })}
            className={swatch(accent === preset.color)}
            style={{ backgroundColor: preset.color }}
          />
        );
      })}
      <label
        title={t("settings.customColor")}
        className={`${swatch(isCustom)} flex items-center justify-center`}
        style={{ background: COLOR_WHEEL }}
      >
        {isCustom && <span className="size-2.5 rounded-full" style={{ backgroundColor: accent }} />}
        <input
          type="color"
          aria-label={t("settings.customColor")}
          value={accent}
          onChange={(event) => {
            const color = normalizeHex(event.target.value);
            if (color) set({ accent: color });
          }}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}

/** Interface size: the same zoom as ⌘+ / ⌘− / ⌘0 (Ctrl on Windows) */
function ZoomControl() {
  const zoom = useSettings((s) => s.zoom);
  const t = useT();
  // The button of the last step (from the button itself, the shortcut or the View menu) looks pressed for a moment
  const [pressed, setPressed] = useState<ZoomDirection | null>(null);
  useEffect(() => {
    let timer = 0;
    const stop = onZoomStep((direction) => {
      setPressed(direction);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setPressed(null), 160);
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, []);
  const pressedClass = (direction: ZoomDirection) =>
    `transition-[color,background-color,transform] active:scale-90 ${pressed === direction ? "scale-90 bg-hover text-fg" : ""}`;

  return (
    <div className="flex items-start gap-2">
      <ShortcutHint shortcut={shortcutLabel("0")}>
        <Button
          variant="ghost"
          disabled={!canStepZoom(zoom, 0)}
          onClick={() => stepZoom(0)}
          className={`h-7 px-2 text-xs ${pressedClass(0)}`}
        >
          {t("settings.reset")}
        </Button>
      </ShortcutHint>
      <div className="flex items-start gap-1">
        <ShortcutHint shortcut={shortcutLabel("−")}>
          <IconButton
            label={t("settings.smaller")}
            disabled={!canStepZoom(zoom, -1)}
            onClick={() => stepZoom(-1)}
            className={`size-7 border border-line-strong bg-surface ${pressedClass(-1)}`}
          >
            <Minus size={14} />
          </IconButton>
        </ShortcutHint>
        <span aria-live="polite" className="flex h-7 w-11 items-center justify-center text-[13px] tabular-nums">
          {zoomPercent(zoom)}
        </span>
        <ShortcutHint shortcut={shortcutLabel("+")}>
          <IconButton
            label={t("settings.larger")}
            disabled={!canStepZoom(zoom, 1)}
            onClick={() => stepZoom(1)}
            className={`size-7 border border-line-strong bg-surface ${pressedClass(1)}`}
          >
            <Plus size={14} />
          </IconButton>
        </ShortcutHint>
      </div>
    </div>
  );
}

/** A control with its keyboard shortcut written underneath */
function ShortcutHint({ shortcut, children }: { shortcut: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      {children}
      <kbd className="font-sans text-[10px] leading-none text-faint">{shortcut}</kbd>
    </div>
  );
}

function SqlPreview({ sql }: { sql: string }) {
  return (
    <pre className="flex-1 rounded bg-surface px-2 py-1.5 font-mono text-[11px] leading-[1.45] text-syntax-text">
      {sql.split(/(SELECT|FROM)/).map((part, index) =>
        part === "SELECT" || part === "FROM" ? (
          <span key={index} className="text-syntax-keyword">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </pre>
  );
}

function TableQueryPicker() {
  const selectStyle = useSettings((s) => s.selectStyle);
  const set = useSettings((s) => s.set);
  const t = useT();

  return (
    <div className="flex flex-col gap-2 px-3 py-2.5">
      <div>
        <div className="text-[13px] font-medium">{t("settings.defaultTableQuery")}</div>
        <div className="text-xs text-faint">{t("settings.defaultTableQueryHint")}</div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {SELECT_STYLES.map((style) => {
          const selected = selectStyle === style.value;
          return (
            <button
              key={style.value}
              type="button"
              aria-pressed={selected}
              title={t(style.description)}
              onClick={() => set({ selectStyle: style.value })}
              className={`flex flex-col gap-1.5 p-1.5 ${choiceClass(selected)}`}
            >
              <span className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-xs font-medium">{t(style.title)}</span>
                <CheckMark selected={selected} />
              </span>
              <SqlPreview sql={style.preview} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const defaultLimit = useSettings((s) => s.defaultLimit);
  const showTableSizes = useSettings((s) => s.showTableSizes);
  const language = useSettings((s) => s.language ?? DEFAULT_LANGUAGE);
  const set = useSettings((s) => s.set);
  const t = useT();

  return (
    <Modal
      title={t("settings.title")}
      onClose={onClose}
      width={560}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t("settings.done")}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <SettingsSection title={t("settings.appearance")}>
          <SettingRow label={t("settings.language")} hint={t("settings.languageHint")}>
            <Select
              value={language}
              onChange={(value) => set({ language: value })}
              options={LANGUAGES.map(({ value, label }) => ({ value, label }))}
              className="w-28"
            />
          </SettingRow>
          <SettingRow label={t("settings.theme")}>
            <ThemePicker />
          </SettingRow>
          <SettingRow label={t("settings.accentColor")} hint={t("settings.accentHint")}>
            <AccentPicker />
          </SettingRow>
          <SettingRow label={t("settings.interfaceSize")}>
            <ZoomControl />
          </SettingRow>
        </SettingsSection>

        <div className="flex flex-col gap-1.5">
          <SettingsSection title={t("settings.preferences")}>
            <TableQueryPicker />
            <SettingRow label={t("settings.showTableSizes")} hint={t("settings.showTableSizesHint")}>
              <Switch
                checked={showTableSizes}
                onChange={(value) => set({ showTableSizes: value })}
                label={t("settings.showTableSizes")}
              />
            </SettingRow>
            <SettingRow label={t("settings.defaultRowLimit")} hint={t("settings.defaultRowLimitHint")}>
              <Select
                value={defaultLimit}
                onChange={(value) => set({ defaultLimit: value })}
                options={[
                  ...LIMITS.map((limit) => ({ value: limit, label: limit.toLocaleString(currentLocale(language)) })),
                  { value: 0, label: t("settings.noLimit") },
                ]}
                className="w-28"
              />
            </SettingRow>
          </SettingsSection>
        </div>
      </div>
    </Modal>
  );
}
