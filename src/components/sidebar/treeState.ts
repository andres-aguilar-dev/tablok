import { create } from "zustand";

/** Expanded tree nodes (by path); nodes not listed use their default value */
export const useTree = create<{ open: Record<string, boolean> }>(() => ({ open: {} }));

export function useOpen(path: string, defaultOpen = false): [boolean, (value?: boolean) => void] {
  const stored = useTree((s) => s.open[path]);
  const open = stored ?? defaultOpen;
  const toggle = (value?: boolean) => useTree.setState((s) => ({ open: { ...s.open, [path]: value ?? !open } }));
  return [open, toggle];
}

export function forgetConnection(connectionId: string) {
  useTree.setState((s) => ({
    open: Object.fromEntries(
      Object.entries(s.open).filter(([path]) => !path.startsWith(`${connectionId}/`) && path !== connectionId),
    ),
  }));
}

/** Sidebar tab: the connection tree or the query history */
export const useSidebarView = create<{ view: "connections" | "history" }>(() => ({ view: "connections" }));
