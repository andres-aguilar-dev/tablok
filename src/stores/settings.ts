import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { Engine, TableDetails } from "../api/api";
import { type SelectStyle, tableQuery } from "../lib/sql";
import {
  DEFAULT_ACCENT,
  DEFAULT_THEME,
  LEGACY_DEFAULT_ACCENT,
  sanitizeAppearance,
  type ThemePreference,
} from "../lib/theme";

export type { SelectStyle, ThemePreference };

type Settings = {
  /** Default query for a table: `SELECT *` or the column list */
  selectStyle: SelectStyle;
  /** Row limit of the default query (LIMIT / TOP); 0 = no limit */
  defaultLimit: number;
  /** Connections sidebar hidden */
  sidebarHidden: boolean;
  /** UI zoom (⌘+ / ⌘−, Ctrl on Windows), 1 = 100% */
  zoom: number;
  /** Color theme */
  theme: ThemePreference;
  /** Accent color (`#rrggbb`) */
  accent: string;
  set: (patch: Partial<Omit<Settings, "set">>) => void;
};

/**
 * v0 → v1: the old defaults (dark theme, blue accent) become the new ones (System theme, Tablok yellow).
 * Other choices are kept.
 */
export function migrateSettings(persisted: unknown, version: number): unknown {
  if (version >= 1 || !persisted || typeof persisted !== "object") return persisted;
  const state = { ...(persisted as Record<string, unknown>) };
  if (state.theme === undefined || state.theme === "dark") state.theme = DEFAULT_THEME;
  if (typeof state.accent !== "string" || state.accent.toLowerCase() === LEGACY_DEFAULT_ACCENT)
    state.accent = DEFAULT_ACCENT;
  return state;
}

// User preferences: persisted in the app's local storage
export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      selectStyle: "star",
      defaultLimit: 100,
      sidebarHidden: false,
      zoom: 1,
      theme: DEFAULT_THEME,
      accent: DEFAULT_ACCENT,
      set: (patch) => set(patch),
    }),
    {
      name: "tablok-settings",
      storage: createJSONStorage(() => localStorage),
      version: 1,
      migrate: migrateSettings,
      partialize: ({ selectStyle, defaultLimit, sidebarHidden, zoom, theme, accent }) => ({
        selectStyle,
        defaultLimit,
        sidebarHidden,
        zoom,
        theme,
        accent,
      }),
      // Settings saved by older versions have no theme / accent: they load as dark with the default blue.
      // `requireBiometric` (a removed option) is dropped.
      merge: (persisted, current) => {
        const { requireBiometric: _removed, ...saved } = (persisted ?? {}) as Partial<Settings> & {
          requireBiometric?: unknown;
        };
        return { ...current, ...saved, ...sanitizeAppearance(persisted) };
      },
    },
  ),
);

export const ZOOM_MIN = 0.7;
export const ZOOM_MAX = 1.8;

/** Zoom after a step (+1 / -1, by 10%) or a reset (0), within the limits */
export function nextZoom(zoom: number, direction: -1 | 0 | 1): number {
  const next = direction === 0 ? 1 : Math.round((zoom + direction * 0.1) * 10) / 10;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
}

/** Whether a step in that direction changes the zoom (false at the limits, or at 100% for a reset) */
export function canStepZoom(zoom: number, direction: -1 | 0 | 1): boolean {
  return nextZoom(zoom, direction) !== zoom;
}

/** Zoom as shown in Settings: `1.1` → `110%` */
export function zoomPercent(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

/** Steps the zoom (+1 / -1) or resets it (0) */
export function stepZoom(direction: -1 | 0 | 1) {
  const { zoom, set } = useSettings.getState();
  set({ zoom: nextZoom(zoom, direction) });
}

/** Default query for a table, using the select style and row limit from the settings */
export function defaultTableQuery(engine: Engine, schema: string, table: string, details?: TableDetails) {
  const { selectStyle, defaultLimit } = useSettings.getState();
  return tableQuery(engine, schema, table, details, selectStyle, defaultLimit);
}
