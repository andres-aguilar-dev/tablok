import { create } from "zustand";

import { api, errorMessage, type Folder, type Library, type Tag } from "../api/api";
import { moveConnection, uniqueName } from "../lib/library";
import { toast } from "./feedback";
import { useWorkspace } from "./workspace";

type LibraryState = Library & {
  /** Folder whose name is being edited in the sidebar */
  renamingFolderId: string | null;

  load: () => Promise<void>;
  /** Adds a folder at the end and starts renaming it */
  createFolder: () => Promise<void>;
  renameFolder: (id: string, name: string) => Promise<void>;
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
    renamingFolderId: null,

    load: async () => {
      const { folders, tags } = await api.getLibrary();
      set({ folders, tags });
    },

    createFolder: async () => {
      const { folders } = get();
      const name = uniqueName(
        "New folder",
        folders.map((f) => f.name),
      );
      const order = folders.reduce((max, f) => Math.max(max, f.order + 1), 0);
      try {
        const library = await api.saveFolders([...folders, { id: "", name, order, collapsed: false }]);
        const created = library.folders.find((f) => !folders.some((old) => old.id === f.id));
        set({ ...library, renamingFolderId: created?.id ?? null });
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    },

    renameFolder: async (id, name) => {
      set({ renamingFolderId: null });
      const trimmed = name.trim();
      const folder = get().folders.find((f) => f.id === id);
      if (!folder || !trimmed || trimmed === folder.name) return;
      await saveFolders(get().folders.map((f) => (f.id === id ? { ...f, name: trimmed } : f)));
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
