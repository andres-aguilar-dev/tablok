// Folders, tags and ordering of the connections in the sidebar (pure helpers)
import type { ConnectionConfig, Folder, Tag } from "../api/api";
import { type MessageKey, type Translate, t } from "../i18n";

/** Id of the built-in Production tag: its connections ask before running anything that writes */
export const PRODUCTION_TAG_ID = "production";

const BUILTIN_TAG_NAMES: Record<string, MessageKey> = {
  production: "lib.tagProduction",
  testing: "lib.tagTesting",
  local: "lib.tagLocal",
};

/** Name to show for a tag: the built-in ones in the UI language, the user's own as they named them */
export function tagName(tag: Pick<Tag, "id" | "name" | "builtin">, translate: Translate = t): string {
  const key = tag.builtin ? BUILTIN_TAG_NAMES[tag.id] : undefined;
  return key ? translate(key) : tag.name;
}

/** Suggested tag colors (the built-in tags use red, amber and green) */
export const TAG_PRESETS = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#22c55e",
  "#14b8a6",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#6b7280",
] as const;

/** Folder icon color when none is chosen (gray) */
export const DEFAULT_FOLDER_COLOR = "#6b7280";

const folderOf = (connection: ConnectionConfig) => connection.folderId ?? null;

/** Sorted by `order`; ties keep their current order (the file order) */
export function byOrder<T extends { order?: number }>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (a.item.order ?? 0) - (b.item.order ?? 0) || a.index - b.index)
    .map(({ item }) => item);
}

export type SidebarGroups = {
  folders: { folder: Folder; connections: ConnectionConfig[] }[];
  /** Connections outside any folder, including those pointing to a folder that no longer exists */
  root: ConnectionConfig[];
};

/** Folders (in order, each with its connections in order) and the root connections */
export function groupConnections(connections: readonly ConnectionConfig[], folders: readonly Folder[]): SidebarGroups {
  const known = new Set(folders.map((folder) => folder.id));
  const sorted = byOrder(connections);
  return {
    folders: byOrder(folders).map((folder) => ({
      folder,
      connections: sorted.filter((connection) => folderOf(connection) === folder.id),
    })),
    root: sorted.filter((connection) => {
      const folder = folderOf(connection);
      return folder === null || !known.has(folder);
    }),
  };
}

/** The connection's tag, if it has one that still exists */
export function tagOf(connection: ConnectionConfig | undefined, tags: readonly Tag[]): Tag | undefined {
  if (!connection?.tagId) return undefined;
  return tags.find((tag) => tag.id === connection.tagId);
}

/** The connections of a level (a folder, or `null` for the root) in order, without `exclude` */
function level(connections: readonly ConnectionConfig[], folderId: string | null, exclude?: string) {
  return byOrder(connections.filter((c) => folderOf(c) === folderId && c.id !== exclude));
}

/**
 * Where a dragged connection lands, as `move_connection` expects it: the folder and the index among
 * that folder's other connections. `target` is the connection it was dropped on (before or after
 * it), or a folder / the root (at the end).
 */
export function dropTarget(
  connections: readonly ConnectionConfig[],
  draggedId: string,
  target: { connectionId: string; after: boolean } | { folderId: string | null },
): { folderId: string | null; index: number } | null {
  if ("folderId" in target) {
    return { folderId: target.folderId, index: level(connections, target.folderId, draggedId).length };
  }
  if (target.connectionId === draggedId) return null;
  const over = connections.find((c) => c.id === target.connectionId);
  if (!over) return null;
  const folderId = folderOf(over);
  const index = level(connections, folderId, draggedId).findIndex((c) => c.id === over.id);
  return { folderId, index: index + (target.after ? 1 : 0) };
}

/**
 * Same as the backend's `move_to`: puts the connection at `index` of the level and renumbers both
 * the level it leaves and the one it enters. Used to update the sidebar before the backend answers.
 */
export function moveConnection(
  connections: readonly ConnectionConfig[],
  id: string,
  folderId: string | null,
  index: number,
): ConnectionConfig[] {
  const moving = connections.find((c) => c.id === id);
  if (!moving) return [...connections];
  const orders = new Map<string, number>();
  const target = level(connections, folderId, id);
  target.splice(Math.min(index, target.length), 0, moving);
  const number = (list: ConnectionConfig[]) => {
    for (const [order, c] of list.entries()) orders.set(c.id, order);
  };
  number(target);
  if (folderOf(moving) !== folderId) number(level(connections, folderOf(moving), id));
  return connections.map((c) => {
    const order = orders.get(c.id);
    if (order === undefined) return c;
    return c.id === id ? { ...c, folderId, order } : { ...c, order };
  });
}

/** Whether moving would leave the connection exactly where it already is */
export function isSamePlace(
  connections: readonly ConnectionConfig[],
  id: string,
  folderId: string | null,
  index: number,
): boolean {
  const moving = connections.find((c) => c.id === id);
  if (!moving || folderOf(moving) !== folderId) return false;
  const current = level(connections, folderId).findIndex((c) => c.id === id);
  return current === Math.min(index, level(connections, folderId, id).length);
}

/** Moves a folder before or after another one and renumbers them all */
export function reorderFolders(folders: readonly Folder[], id: string, targetId: string, after: boolean): Folder[] {
  const sorted = byOrder(folders);
  const moving = sorted.find((folder) => folder.id === id);
  if (!moving || id === targetId) return sorted;
  const rest = sorted.filter((folder) => folder.id !== id);
  const index = rest.findIndex((folder) => folder.id === targetId);
  if (index === -1) return sorted;
  rest.splice(index + (after ? 1 : 0), 0, moving);
  return rest.map((folder, order) => ({ ...folder, order }));
}

/** `base`, or `base 2`, `base 3`… if that name is taken (case-insensitive) */
export function uniqueName(base: string, taken: readonly string[]): string {
  const names = new Set(taken.map((name) => name.trim().toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  let n = 2;
  while (names.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}
