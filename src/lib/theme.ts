import type { MessageKey } from "../i18n";
import { contrastRatio, normalizeHex, parseHex, type Rgb, toHex } from "./color";

// Appearance options (theme and accent color). The colors themselves live in styles.css.

/** Theme actually applied to the UI */
export type ThemeName = "dark" | "light";
/** Theme chosen in Settings: "system" follows the OS light / dark appearance */
export type ThemePreference = "system" | ThemeName;

export const DEFAULT_THEME: ThemePreference = "system";
/** Tablok yellow (the logo's color) */
export const DEFAULT_ACCENT = "#ffdc00";
/** Default accent of versions before the Tablok yellow (migrated to the new default) */
export const LEGACY_DEFAULT_ACCENT = "#2f7cf6";

/**
 * `name` is the English name; `nameKey` its message, for the UI (`t(preset.nameKey)`). This module
 * can't translate by itself: the settings store imports it, and i18n imports the settings store.
 */
export const ACCENT_PRESETS: { name: string; nameKey: MessageKey; color: string }[] = [
  { name: "Tablok yellow", nameKey: "lib.accentYellow", color: DEFAULT_ACCENT },
  { name: "Blue", nameKey: "lib.accentBlue", color: LEGACY_DEFAULT_ACCENT },
  { name: "Violet", nameKey: "lib.accentViolet", color: "#7c5cff" },
  { name: "Pink", nameKey: "lib.accentPink", color: "#e0459b" },
  { name: "Red", nameKey: "lib.accentRed", color: "#e5484d" },
  { name: "Orange", nameKey: "lib.accentOrange", color: "#e8590c" },
  { name: "Green", nameKey: "lib.accentGreen", color: "#16a34a" },
  { name: "Teal", nameKey: "lib.accentTeal", color: "#0d9488" },
  { name: "Graphite", nameKey: "lib.accentGraphite", color: "#6b7280" },
];

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "dark" || value === "light";
}

/** Theme to apply for a preference, given whether the OS is in dark mode */
export function resolveTheme(preference: ThemePreference, systemDark: boolean): ThemeName {
  if (preference === "system") return systemDark ? "dark" : "light";
  return preference;
}

/** Theme and accent from persisted settings, falling back to the defaults when missing or invalid */
export function sanitizeAppearance(persisted: unknown): { theme: ThemePreference; accent: string } {
  const state = (persisted && typeof persisted === "object" ? persisted : {}) as Record<string, unknown>;
  return {
    theme: isThemePreference(state.theme) ? state.theme : DEFAULT_THEME,
    accent: normalizeHex(state.accent) ?? DEFAULT_ACCENT,
  };
}

// Lightest dark background / darkest light background the accent text sits on (raised / sidebar in styles.css)
const DARK_BACKGROUND: Rgb = { r: 0x18, g: 0x1d, b: 0x26 };
const LIGHT_BACKGROUND: Rgb = { r: 0xf2, g: 0xf3, b: 0xf5 };

function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  return { r: a.r + (b.r - a.r) * amount, g: a.g + (b.g - a.g) * amount, b: a.b + (b.b - a.b) * amount };
}

/**
 * Accent color for text and icons on the theme's backgrounds: starts from the usual tint (lighter on
 * dark, darker on light) and keeps moving towards white / black until it reaches 4.5:1 contrast, so
 * light accents such as yellow stay readable on the light theme.
 */
export function accentTextColor(accent: string, theme: ThemeName): string {
  const rgb = parseHex(accent) ?? (parseHex(DEFAULT_ACCENT) as Rgb);
  const [background, target, start] =
    theme === "dark"
      ? [DARK_BACKGROUND, { r: 255, g: 255, b: 255 }, 0.4]
      : [LIGHT_BACKGROUND, { r: 0, g: 0, b: 0 }, 0.22];
  let amount = start;
  let color = mix(rgb, target, amount);
  while (contrastRatio(color, background) < 4.5 && amount < 1) {
    amount = Math.min(1, amount + 0.04);
    color = mix(rgb, target, amount);
  }
  return toHex(color);
}
