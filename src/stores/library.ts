import { create } from "zustand";

import { api, errorMessage, type Folder, type Library, type Tag } from "../api/api";
import { t } from "../i18n";
import { moveConnection, uniqueName } from "../lib/library";
import { toast } from "./feedback";
import { useWorkspace } from "./workspace";

type LibraryState = Library & {
  load: () => Promise<void>;
  /** Adds a folder at the end */
  createFolder: (name: string, color: string) => Promise<void>;
  /** Renames and / or recolors a folder */
  updateFolder: (id: string, patch: { name: string; color: string }) => Promise<void>;
  setFolderCollapsed: (id: string, collapsed: boolean) => Promise<void>;
  /** Deletes a folder; its connections go back to the root */
  deleteFolder: (id: string) => Promise<void>;
  saveFolders: (folders: Folder[]) => Promise<void>;
  saveTags: (tags: Tag[]) => Promise<void>;
  moveConnection: (id: string, folderId: string | null, index: number) => Promise<void>;
};

export const useLibrary = create<LibraryState>((set, get) => {
  /** Saves the folders, showing the change right away; reloads both lists if the backend refuses it */
  const saveFolders = async (folders: Folder[], options: { reloadConnections?: boolean } = {}) => {
    const previous = get().folders;
    set({ folders });
    try {
      set(await api.saveFolders(folders));
      if (options.reloadConnections) await useWorkspace.getState().loadConnections();
    } catch (error) {
      set({ folders: previous });
      toast(errorMessage(error), "error");
    }
  };

  return {
    folders: [],
    tags: [],

    load: async () => {
      const { folders, tags } = await api.getLibrary();
      set({ folders, tags });
    },

    createFolder: async (name, color) => {
      const { folders } = get();
      const unique = uniqueName(
        name.trim() || t("lib.newFolder"),
        folders.map((f) => f.name),
      );
      const order = folders.reduce((max, f) => Math.max(max, f.order + 1), 0);
      try {
        set(await api.saveFolders([...folders, { id: "", name: unique, order, collapsed: false, color }]));
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    },

    updateFolder: async (id, { name, color }) => {
      const folder = get().folders.find((f) => f.id === id);
      const trimmed = name.trim();
      if (!folder || !trimmed || (trimmed === folder.name && color === folder.color)) return;
      await saveFolders(get().folders.map((f) => (f.id === id ? { ...f, name: trimmed, color } : f)));
    },

    setFolderCollapsed: (id, collapsed) =>
      saveFolders(get().folders.map((f) => (f.id === id ? { ...f, collapsed } : f))),

    deleteFolder: (id) =>
      saveFolders(
        get().folders.filter((f) => f.id !== id),
        { reloadConnections: true },
      ),

    saveFolders: (folders) => saveFolders(folders),

    saveTags: async (tags) => {
      set(await api.saveTags(tags));
      // Deleted tags were cleared from their connections
      await useWorkspace.getState().loadConnections();
    },

    moveConnection: async (id, folderId, index) => {
      const workspace = useWorkspace.getState();
      const previous = workspace.connections;
      useWorkspace.setState({ connections: moveConnection(previous, id, folderId, index) });
      try {
        useWorkspace.setState({ connections: await api.moveConnection(id, folderId, index) });
      } catch (error) {
        useWorkspace.setState({ connections: previous });
        toast(errorMessage(error), "error");
      }
    },
  };
});
