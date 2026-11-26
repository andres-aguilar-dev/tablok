import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { useSettings } from "../stores/settings";
import { readableTextOn } from "./color";
import type { ThemeName } from "./theme";

/** Applies the theme and accent color to the document (the CSS variables in styles.css react to it) */
export function applyAppearance(theme: ThemeName, accent: string) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-fg", readableTextOn(accent));
}

// Native window chrome (appearance of native controls, window background while resizing)
let nativeTheme: ThemeName | null = null;
function syncNativeWindow(theme: ThemeName) {
  // With the browser mock data there's no Tauri window
  if (theme === nativeTheme || !isTauri()) return;
  nativeTheme = theme;
  const window = getCurrentWindow();
  window.setTheme(theme).catch(() => {});
  const background = getComputedStyle(document.documentElement).getPropertyValue("--app").trim();
  if (background) window.setBackgroundColor(background).catch(() => {});
}

/**
 * Applies the saved appearance now and keeps it in sync with the settings. The store subscription
 * runs synchronously on every change, before React re-renders, so components that read the CSS
 * variables while rendering (the results grid) already see the new colors.
 */
export function startAppearanceSync() {
  const apply = ({ theme, accent }: { theme: ThemeName; accent: string }) => {
    applyAppearance(theme, accent);
    syncNativeWindow(theme);
  };
  apply(useSettings.getState());
  return useSettings.subscribe((state, previous) => {
    if (state.theme !== previous.theme || state.accent !== previous.accent) apply(state);
  });
}
