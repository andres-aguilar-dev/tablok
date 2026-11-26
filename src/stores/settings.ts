import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { Engine, TableDetails } from "../api/api";
import { type SelectStyle, tableQuery } from "../lib/sql";

export type { SelectStyle };

type Settings = {
  /** Default query for a table: `SELECT *` or the column list */
  selectStyle: SelectStyle;
  /** Row limit of the default query (LIMIT / TOP); 0 = no limit */
  defaultLimit: number;
  /** Connections sidebar hidden */
  sidebarHidden: boolean;
  /** UI zoom (⌘+ / ⌘−), 1 = 100% */
  zoom: number;
  set: (patch: Partial<Omit<Settings, "set">>) => void;
};

// User preferences: persisted in the app's local storage
export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      selectStyle: "star",
      defaultLimit: 100,
      sidebarHidden: false,
      zoom: 1,
      set: (patch) => set(patch),
    }),
    {
      name: "tablok-settings",
      storage: createJSONStorage(() => localStorage),
      partialize: ({ selectStyle, defaultLimit, sidebarHidden, zoom }) => ({
        selectStyle,
        defaultLimit,
        sidebarHidden,
        zoom,
      }),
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
