import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";

import { useSettings } from "../stores/settings";
import { readableTextOn } from "./color";
import { accentTextColor, resolveTheme, type ThemeName, type ThemePreference } from "./theme";

const systemDarkQuery = () =>
  typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

/** Applies the theme and accent color to the document (the CSS variables in styles.css react to it) */
export function applyAppearance(theme: ThemeName, accent: string) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-fg", readableTextOn(accent));
  root.style.setProperty("--accent-text-dark", accentTextColor(accent, "dark"));
  root.style.setProperty("--accent-text-light", accentTextColor(accent, "light"));
}

// Native window chrome (appearance of native controls, window background while resizing)
let nativeState: string | null = null;
function syncNativeWindow(preference: ThemePreference, theme: ThemeName) {
  // With the browser mock data there's no Tauri window
  const state = `${preference}:${theme}`;
  if (state === nativeState || !isTauri()) return;
  nativeState = state;
  const window = getCurrentWindow();
  // `null` follows the OS appearance (which also drives prefers-color-scheme in the webview)
  window.setTheme(preference === "system" ? null : theme).catch(() => {});
  const background = getComputedStyle(document.documentElement).getPropertyValue("--app").trim();
  if (background) window.setBackgroundColor(background).catch(() => {});
}

/**
 * Applies the saved appearance now and keeps it in sync with the settings and, for the "System" theme,
 * with the OS light / dark mode. The store subscription runs synchronously on every change, before React
 * re-renders, so components that read the CSS variables while rendering (the results grid) see the new colors.
 */
export function startAppearanceSync() {
  const query = systemDarkQuery();
  const apply = () => {
    const { theme: preference, accent } = useSettings.getState();
    const theme = resolveTheme(preference, query?.matches ?? true);
    applyAppearance(theme, accent);
    syncNativeWindow(preference, theme);
    if (useResolvedTheme.getState().theme !== theme) useResolvedTheme.setState({ theme });
  };
  apply();
  query?.addEventListener("change", () => {
    if (useSettings.getState().theme === "system") apply();
  });
  return useSettings.subscribe((state, previous) => {
    if (state.theme !== previous.theme || state.accent !== previous.accent) apply();
  });
}

/** Theme currently applied to the document (resolved from "System" when needed) */
export const useResolvedTheme = create<{ theme: ThemeName }>(() => ({ theme: "dark" }));
