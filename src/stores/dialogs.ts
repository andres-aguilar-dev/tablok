import { create } from "zustand";

/** Folder dialog: create a new folder or edit one (name and color) */
export type FolderDialog = { mode: "new" } | { mode: "edit"; folderId: string };

/** App-wide dialogs that can be opened from several places (sidebar, context menus, native app menu) */
export const useDialogs = create<{ settingsOpen: boolean; folder: FolderDialog | null }>(() => ({
  settingsOpen: false,
  folder: null,
}));

export const openSettings = () => useDialogs.setState({ settingsOpen: true });
export const closeSettings = () => useDialogs.setState({ settingsOpen: false });
export const openFolderDialog = (folder: FolderDialog) => useDialogs.setState({ folder });
export const closeFolderDialog = () => useDialogs.setState({ folder: null });
