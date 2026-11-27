import { useQuery } from "@tanstack/react-query";
import { Check, Fingerprint, Monitor, Moon, Sun } from "lucide-react";

import { api, type UnlockMethod, type UnlockStatus } from "../../api/api";
import { normalizeHex } from "../../lib/color";
import { isMac, isWindows } from "../../lib/platform";
import type { ThemeName } from "../../lib/theme";
import { ACCENT_PRESETS } from "../../lib/theme";
import { type SelectStyle, type ThemePreference, useSettings } from "../../stores/settings";
import { Button } from "../ui/button";
import { Modal } from "../ui/modal";
import { Select } from "../ui/select";

const LIMITS = [50, 100, 200, 500, 1000, 5000];

const SELECT_STYLES: { value: SelectStyle; title: string; description: string; preview: string }[] = [
  {
    value: "star",
    title: "All columns (*)",
    description: "Short query that always returns every column.",
    preview: "SELECT *\nFROM public.users",
  },
  {
    value: "columns",
    title: "Column list",
    description: "Lists each column so you can remove the ones you don't need.",
    preview: "SELECT\n  id,\n  name,\n  email\nFROM public.users",
  },
];

const THEMES: { value: ThemePreference; title: string; icon: typeof Moon }[] = [
  { value: "system", title: "System", icon: Monitor },
  { value: "dark", title: "Dark", icon: Moon },
  { value: "light", title: "Light", icon: Sun },
];

// Custom color button: a color wheel until a custom color is chosen
const COLOR_WHEEL =
  "conic-gradient(hsl(0 85% 60%), hsl(60 85% 55%), hsl(120 65% 45%), hsl(180 75% 45%), hsl(240 80% 62%), hsl(300 75% 58%), hsl(360 85% 60%))";

/** Round check mark of the selectable cards */
function CheckMark({ selected }: { selected: boolean }) {
  return (
    <span
      className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
        selected ? "border-accent bg-accent text-accent-fg" : "border-line-strong"
      }`}
    >
      {selected && <Check size={11} strokeWidth={3} />}
    </span>
  );
}

/** Miniature window rendered with the given theme's colors ("System" shows dark and light side by side) */
function ThemePreview({ theme }: { theme: ThemePreference }) {
  if (theme === "system") {
    return (
      <div className="relative h-16 overflow-hidden rounded-md">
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
    <div data-theme={theme} className="flex h-16 overflow-hidden rounded-md border border-line bg-app">
      <div className="flex w-1/3 flex-col gap-1.5 border-r border-line bg-sidebar p-2">
        <span className="h-1.5 w-3/4 rounded-full bg-fg/20" />
        <span className="h-2 w-full rounded-sm bg-selected" />
        <span className="h-1.5 w-2/3 rounded-full bg-fg/20" />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 bg-surface p-2">
        <span className="h-1.5 w-1/2 rounded-full bg-syntax-keyword/80" />
        <span className="h-1.5 w-3/4 rounded-full bg-fg/15" />
        <span className="mt-auto h-2.5 w-8 self-end rounded-sm bg-accent" />
      </div>
    </div>
  );
}

function AppearanceSection() {
  const theme = useSettings((s) => s.theme);
  const accent = useSettings((s) => s.accent);
  const set = useSettings((s) => s.set);
  const isCustom = !ACCENT_PRESETS.some((preset) => preset.color === accent);
  const swatch = (selected: boolean) =>
    `relative size-5 shrink-0 rounded-full ring-offset-2 ring-offset-panel transition-shadow ${
      selected ? "ring-2 ring-accent" : "hover:ring-2 hover:ring-line-strong"
    }`;

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Appearance</h3>

      <div className="flex flex-col gap-2">
        <div className="text-[13px] font-medium">Theme</div>
        <div className="grid grid-cols-3 gap-2">
          {THEMES.map(({ value, title, icon: Icon }) => {
            const selected = theme === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => set({ theme: value })}
                className={`flex flex-col gap-2.5 rounded-lg border p-2.5 text-left transition-colors ${
                  selected ? "border-accent bg-accent/10" : "border-line-strong hover:bg-hover"
                }`}
              >
                <ThemePreview theme={value} />
                <span className="flex items-center justify-between gap-2 px-0.5">
                  <span className="flex items-center gap-1.5 text-[13px] font-medium">
                    <Icon size={14} className="text-muted" /> {title}
                  </span>
                  <CheckMark selected={selected} />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-lg border border-line-strong px-3 py-2.5">
        <div>
          <div className="text-[13px] font-medium">Accent color</div>
          <div className="text-xs text-faint">Buttons, selection and highlights.</div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          {ACCENT_PRESETS.map((preset) => (
            <button
              key={preset.color}
              type="button"
              title={preset.name}
              aria-label={preset.name}
              aria-pressed={accent === preset.color}
              onClick={() => set({ accent: preset.color })}
              className={swatch(accent === preset.color)}
              style={{ backgroundColor: preset.color }}
            />
          ))}
          <label
            title="Custom color"
            className={`${swatch(isCustom)} flex items-center justify-center`}
            style={{ background: COLOR_WHEEL }}
          >
            {isCustom && <span className="size-3 rounded-full" style={{ backgroundColor: accent }} />}
            <input
              type="color"
              aria-label="Custom color"
              value={accent}
              onChange={(event) => {
                const color = normalizeHex(event.target.value);
                if (color) set({ accent: color });
              }}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
        </div>
      </div>
    </section>
  );
}

// Until the backend answers, the method this platform would use
const PLATFORM_METHOD: UnlockMethod = isMac ? "touchId" : isWindows ? "windowsHello" : "none";

const UNLOCK_LABEL: Record<UnlockMethod, string> = {
  touchId: "Require Touch ID to connect",
  windowsHello: "Require Windows Hello to connect",
  none: "Require authentication to connect",
};

function unlockHint(method: UnlockMethod, status: UnlockStatus | undefined) {
  if (method === "windowsHello") {
    if (status && !status.supported) return `${status.detail ?? "Windows Hello isn't available on this PC"}.`;
    return "Asked once (face, fingerprint or PIN) each time you open a connection whose password is saved in the Credential Manager.";
  }
  if (status && !status.supported) return "Not available on this platform.";
  if (status && !status.biometrics) return "Touch ID isn't set up: your Mac password will be asked instead.";
  return "Asked once each time you open a connection whose password is saved in the Keychain.";
}

function SecuritySection() {
  const requireBiometric = useSettings((s) => s.requireBiometric);
  const set = useSettings((s) => s.set);
  const status = useQuery({ queryKey: ["unlockStatus"], queryFn: api.unlockStatus, staleTime: 0 });
  const supported = status.data?.supported ?? true;
  const method = status.data?.method ?? PLATFORM_METHOD;

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Security</h3>
      <label
        className={`flex items-center justify-between gap-4 rounded-lg border border-line-strong px-3 py-2.5 ${
          supported ? "cursor-pointer" : "opacity-60"
        }`}
      >
        <div className="flex items-start gap-2.5">
          <Fingerprint size={16} className="mt-0.5 shrink-0 text-muted" />
          <div>
            <div className="text-[13px] font-medium">{UNLOCK_LABEL[method]}</div>
            <div className="text-xs text-faint" title={status.data?.detail ?? undefined}>
              {unlockHint(method, status.data)}
            </div>
          </div>
        </div>
        <input
          type="checkbox"
          checked={supported && requireBiometric}
          disabled={!supported}
          onChange={(event) => set({ requireBiometric: event.target.checked })}
          className="size-4 shrink-0 accent-accent"
        />
      </label>
    </section>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const selectStyle = useSettings((s) => s.selectStyle);
  const defaultLimit = useSettings((s) => s.defaultLimit);
  const set = useSettings((s) => s.set);

  return (
    <Modal
      title="Settings"
      onClose={onClose}
      width={560}
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        <AppearanceSection />

        <section className="flex flex-col gap-3">
          <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Preferences</h3>

          <div className="flex flex-col gap-2">
            <div>
              <div className="text-[13px] font-medium">Default table query</div>
              <div className="text-xs text-faint">What appears in the editor when you open a table from the tree.</div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {SELECT_STYLES.map((style) => {
                const selected = selectStyle === style.value;
                return (
                  <button
                    key={style.value}
                    type="button"
                    onClick={() => set({ selectStyle: style.value })}
                    className={`flex flex-col gap-2 rounded-lg border p-3 text-left transition-colors ${
                      selected ? "border-accent bg-accent/10" : "border-line-strong hover:bg-hover"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium">{style.title}</span>
                      <CheckMark selected={selected} />
                    </span>
                    <span className="text-xs text-muted">{style.description}</span>
                    <pre className="rounded-md bg-surface px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-syntax-text">
                      {style.preview.split(/(SELECT|FROM)/).map((part, index) =>
                        part === "SELECT" || part === "FROM" ? (
                          <span key={index} className="text-syntax-keyword">
                            {part}
                          </span>
                        ) : (
                          part
                        ),
                      )}
                    </pre>
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between gap-4 rounded-lg border border-line-strong px-3 py-2.5">
              <div>
                <div className="text-[13px] font-medium">Default row limit</div>
                <div className="text-xs text-faint">Added to the query as LIMIT (Postgres) or TOP (SQL Server).</div>
              </div>
              <Select
                value={defaultLimit}
                onChange={(value) => set({ defaultLimit: value })}
                options={[
                  ...LIMITS.map((limit) => ({ value: limit, label: limit.toLocaleString("en-US") })),
                  { value: 0, label: "No limit" },
                ]}
                className="w-32 shrink-0"
              />
            </div>
            <p className="text-[11px] text-faint">
              Applies to tables you open from now on. In an already open tab, use “Restore default query”.
            </p>
          </div>
        </section>

        <SecuritySection />
      </div>
    </Modal>
  );
}
