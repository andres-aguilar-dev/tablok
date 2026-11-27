import { create } from "zustand";

/** Folder dialog: create a new folder or edit one (name and color) */
export type FolderDialog = { mode: "new" } | { mode: "edit"; folderId: string };

/** Save query dialog: save a tab's SQL as a new saved query, or rename a saved query */
export type SaveQueryDialog = { mode: "save"; tabId: string } | { mode: "rename"; savedId: string };

/** App-wide dialogs that can be opened from several places (sidebar, context menus, native app menu) */
export const useDialogs = create<{
  settingsOpen: boolean;
  folder: FolderDialog | null;
  saveQuery: SaveQueryDialog | null;
}>(() => ({
  settingsOpen: false,
  folder: null,
  saveQuery: null,
}));

export const openSettings = () => useDialogs.setState({ settingsOpen: true });
export const closeSettings = () => useDialogs.setState({ settingsOpen: false });
export const openFolderDialog = (folder: FolderDialog) => useDialogs.setState({ folder });
export const closeFolderDialog = () => useDialogs.setState({ folder: null });
export const openSaveQueryDialog = (saveQuery: SaveQueryDialog) => useDialogs.setState({ saveQuery });
export const closeSaveQueryDialog = () => useDialogs.setState({ saveQuery: null });
