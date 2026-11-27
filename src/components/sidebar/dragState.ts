// Drag and drop of connections and folders in the sidebar (native HTML5 drag and drop)
import type { DragEvent, HTMLAttributes } from "react";
import { create } from "zustand";

import { dropTarget, isSamePlace, reorderFolders } from "../../lib/library";
import { useLibrary } from "../../stores/library";
import { useWorkspace } from "../../stores/workspace";

export type Dragged = { kind: "connection" | "folder"; id: string };
export type DropPosition = "before" | "after" | "into";
/** Where the dragged item would land: next to / into a connection or folder, or the root (`id: null`) */
export type DropSpot = { kind: "connection" | "folder" | "root"; id: string | null; position: DropPosition };

export const useDrag = create<{ dragged: Dragged | null; spot: DropSpot | null }>(() => ({
  dragged: null,
  spot: null,
}));

const MIME = "application/x-tablok-item";

const reset = () => useDrag.setState({ dragged: null, spot: null });

/** Makes a row draggable */
export function dragSource(item: Dragged, enabled = true): HTMLAttributes<HTMLDivElement> {
  if (!enabled) return {};
  return {
    draggable: true,
    onDragStart: (event) => {
      event.stopPropagation();
      event.dataTransfer.effectAllowed = "move";
      // Some engines only start a drag that carries data
      event.dataTransfer.setData(MIME, item.id);
      useDrag.setState({ dragged: item, spot: null });
    },
    onDragEnd: reset,
  };
}

/** Upper or lower half of the element under the pointer */
export function half(event: DragEvent<HTMLElement>): "before" | "after" {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
}

/**
 * Makes a row (or area) a drop target. `resolve` says where the dragged item would land on it,
 * or `null` if it can't be dropped there.
 */
export function dropZone(
  target: Pick<DropSpot, "kind" | "id">,
  resolve: (dragged: Dragged, event: DragEvent<HTMLElement>) => DropPosition | null,
): HTMLAttributes<HTMLDivElement> {
  const isCurrent = (spot: DropSpot | null) => spot?.kind === target.kind && spot.id === target.id;
  return {
    onDragOver: (event) => {
      const { dragged, spot } = useDrag.getState();
      if (!dragged) return;
      const position = resolve(dragged, event);
      if (!position) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      if (!isCurrent(spot) || spot?.position !== position) useDrag.setState({ spot: { ...target, position } });
    },
    onDragLeave: (event) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      if (isCurrent(useDrag.getState().spot)) useDrag.setState({ spot: null });
    },
    onDrop: (event) => {
      const { dragged, spot } = useDrag.getState();
      reset();
      if (!dragged || !spot || !isCurrent(spot)) return;
      event.preventDefault();
      event.stopPropagation();
      void drop(dragged, spot);
    },
  };
}

/** Drop indicator for a row: only while something is dragged over it */
export function useDropIndicator(kind: DropSpot["kind"], id: string | null): DropPosition | null {
  return useDrag((s) => (s.spot?.kind === kind && s.spot.id === id ? s.spot.position : null));
}

async function drop(dragged: Dragged, spot: DropSpot) {
  const library = useLibrary.getState();
  if (dragged.kind === "folder") {
    if (spot.kind !== "folder" || !spot.id || spot.position === "into") return;
    await library.saveFolders(reorderFolders(library.folders, dragged.id, spot.id, spot.position === "after"));
    return;
  }
  const { connections } = useWorkspace.getState();
  const move = dropTarget(
    connections,
    dragged.id,
    spot.kind === "connection" && spot.id
      ? { connectionId: spot.id, after: spot.position === "after" }
      : { folderId: spot.kind === "folder" ? spot.id : null },
  );
  if (!move || isSamePlace(connections, dragged.id, move.folderId, move.index)) return;
  await library.moveConnection(dragged.id, move.folderId, move.index);
  const folder = library.folders.find((f) => f.id === move.folderId);
  if (folder?.collapsed) await useLibrary.getState().setFolderCollapsed(folder.id, false);
}
