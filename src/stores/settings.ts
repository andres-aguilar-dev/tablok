import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { Engine, TableDetails } from "../api/api";
import type { Language } from "../i18n";
import { type SelectStyle, type TableSort, tableQuery } from "../lib/sql";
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
  /** Size of each table next to its name in the sidebar (when the server tells it) */
  showTableSizes: boolean;
  /** UI language; null until the user picks one on first launch (the UI is in English meanwhile) */
  language: Language | null;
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

/**
 * Languages the settings accept (kept here: importing the catalogues would make a cycle). Declared
 * before the store: it's read while the saved settings load, as the store is created.
 */
const SUPPORTED_LANGUAGES: readonly Language[] = ["en", "es"];

// User preferences: persisted in the app's local storage
export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      selectStyle: "star",
      defaultLimit: 100,
      showTableSizes: true,
      sidebarHidden: false,
      zoom: 1,
      theme: DEFAULT_THEME,
      accent: DEFAULT_ACCENT,
      language: null,
      set: (patch) => set(patch),
    }),
    {
      name: "tablok-settings",
      storage: createJSONStorage(() => localStorage),
      version: 1,
      migrate: migrateSettings,
      partialize: ({ selectStyle, defaultLimit, sidebarHidden, zoom, theme, accent, language, showTableSizes }) => ({
        showTableSizes,
        selectStyle,
        defaultLimit,
        sidebarHidden,
        zoom,
        theme,
        accent,
        language,
      }),
      // Settings saved by older versions have no theme / accent: they load as dark with the default blue.
      // `requireBiometric` (a removed option) is dropped.
      merge: (persisted, current) => {
        const { requireBiometric: _removed, ...saved } = (persisted ?? {}) as Partial<Settings> & {
          requireBiometric?: unknown;
        };
        // An unknown language (e.g. from a newer version) counts as not chosen yet
        const language = SUPPORTED_LANGUAGES.includes(saved.language as Language) ? (saved.language as Language) : null;
        return { ...current, ...saved, ...sanitizeAppearance(persisted), language };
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

export type ZoomDirection = -1 | 0 | 1;

const zoomListeners = new Set<(direction: ZoomDirection) => void>();

/** Steps the zoom (+1 / -1) or resets it (0), and tells `onZoomStep` listeners when it changed */
export function stepZoom(direction: ZoomDirection) {
  const { zoom, set } = useSettings.getState();
  if (!canStepZoom(zoom, direction)) return;
  set({ zoom: nextZoom(zoom, direction) });
  for (const listener of zoomListeners) listener(direction);
}

/** Runs `listener` after each zoom change made with `stepZoom` (buttons, shortcuts, View menu); returns the unsubscribe */
export function onZoomStep(listener: (direction: ZoomDirection) => void): () => void {
  zoomListeners.add(listener);
  return () => zoomListeners.delete(listener);
}

/** Default query for a table, using the select style and row limit from the settings; `where` filters it, `sort` orders it and `hidden` columns are left out */
export function defaultTableQuery(
  engine: Engine,
  schema: string,
  table: string,
  details?: TableDetails,
  where: string | null = null,
  sort: TableSort | null = null,
  hidden: readonly string[] = [],
) {
  const { selectStyle, defaultLimit } = useSettings.getState();
  return tableQuery(engine, schema, table, details, selectStyle, defaultLimit, where, sort, hidden);
}
