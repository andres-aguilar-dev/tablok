import { normalizeHex } from "./color";

// Appearance options (theme and accent color). The colors themselves live in styles.css.

export type ThemeName = "dark" | "light";

export const DEFAULT_THEME: ThemeName = "dark";
export const DEFAULT_ACCENT = "#2f7cf6";

export const ACCENT_PRESETS: { name: string; color: string }[] = [
  { name: "Blue", color: DEFAULT_ACCENT },
  { name: "Violet", color: "#7c5cff" },
  { name: "Pink", color: "#e0459b" },
  { name: "Red", color: "#e5484d" },
  { name: "Orange", color: "#e8590c" },
  { name: "Green", color: "#16a34a" },
  { name: "Teal", color: "#0d9488" },
  { name: "Graphite", color: "#6b7280" },
];

export function isThemeName(value: unknown): value is ThemeName {
  return value === "dark" || value === "light";
}

/** Theme and accent from persisted settings, falling back to the defaults when missing or invalid */
export function sanitizeAppearance(persisted: unknown): { theme: ThemeName; accent: string } {
  const state = (persisted && typeof persisted === "object" ? persisted : {}) as Record<string, unknown>;
  return {
    theme: isThemeName(state.theme) ? state.theme : DEFAULT_THEME,
    accent: normalizeHex(state.accent) ?? DEFAULT_ACCENT,
  };
}
