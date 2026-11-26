import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type SelectStyle = "star" | "columns";

type Settings = {
  /** Consulta por defecto de una tabla: `SELECT *` o la lista de columnas */
  selectStyle: SelectStyle;
  /** Filas de la consulta por defecto (LIMIT / TOP); 0 = sin límite */
  defaultLimit: number;
  /** Barra lateral de conexiones oculta */
  sidebarHidden: boolean;
  /** Zoom de la interfaz (⌘+ / ⌘−), 1 = 100 % */
  zoom: number;
  set: (patch: Partial<Omit<Settings, "set">>) => void;
};

// Preferencias del usuario: se guardan en el almacenamiento local de la app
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
      partialize: ({ selectStyle, defaultLimit, sidebarHidden, zoom }) => ({ selectStyle, defaultLimit, sidebarHidden, zoom }),
    },
  ),
);

const ZOOM_MIN = 0.7;
const ZOOM_MAX = 1.8;

/** Cambia el zoom un paso (+1 / -1) o lo restablece (0) */
export function stepZoom(direction: -1 | 0 | 1) {
  const { zoom, set } = useSettings.getState();
  const next = direction === 0 ? 1 : Math.round((zoom + direction * 0.1) * 10) / 10;
  set({ zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next)) });
}
