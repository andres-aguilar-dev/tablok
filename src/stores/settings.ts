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
  /** Ask for Touch ID / Windows Hello before using a password saved in the Keychain / Credential Manager */
  requireBiometric: boolean;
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
      requireBiometric: true,
      set: (patch) => set(patch),
    }),
    {
      name: "tablok-settings",
      storage: createJSONStorage(() => localStorage),
      version: 1,
      migrate: migrateSettings,
      partialize: ({ selectStyle, defaultLimit, sidebarHidden, zoom, theme, accent, requireBiometric }) => ({
        selectStyle,
        defaultLimit,
        sidebarHidden,
        zoom,
        theme,
        accent,
        requireBiometric,
      }),
      // Settings saved by older versions have no theme / accent: they load as dark with the default blue.
      // Without `requireBiometric` (or with an invalid one) the unlock gate stays on.
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<Settings>;
        return {
          ...current,
          ...saved,
          ...sanitizeAppearance(persisted),
          requireBiometric: saved.requireBiometric !== false,
        };
      },
    },
  ),
);

const ZOOM_MIN = 0.7;
const ZOOM_MAX = 1.8;

/** Steps the zoom (+1 / -1) or resets it (0) */
export function stepZoom(direction: -1 | 0 | 1) {
  const { zoom, set } = useSettings.getState();
  const next = direction === 0 ? 1 : Math.round((zoom + direction * 0.1) * 10) / 10;
  set({ zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next)) });
}

/** Default query for a table, using the select style and row limit from the settings */
export function defaultTableQuery(engine: Engine, schema: string, table: string, details?: TableDetails) {
  const { selectStyle, defaultLimit } = useSettings.getState();
  return tableQuery(engine, schema, table, details, selectStyle, defaultLimit);
}
