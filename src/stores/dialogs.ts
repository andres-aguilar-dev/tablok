import { create } from "zustand";

/** App-wide dialogs that can be opened from several places (sidebar button, native app menu) */
export const useDialogs = create<{ settingsOpen: boolean }>(() => ({ settingsOpen: false }));

export const openSettings = () => useDialogs.setState({ settingsOpen: true });
export const closeSettings = () => useDialogs.setState({ settingsOpen: false });
