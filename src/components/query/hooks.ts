import { useEffect, useMemo } from "react";

import type { TableDetails } from "../../lib/api";
import { keys, queryClient } from "../../lib/queries";
import type { Tab } from "../../lib/workspace";

/** ⌘S saves the active tab's changes */
export function useSaveShortcut(active: boolean, saveChanges: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveChanges();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, saveChanges]);
}

/** Known tables and columns for autocompletion (whatever is already loaded in the tree) */
export function useCompletionSchema(tab: Tab, details: TableDetails | undefined) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: recompute when a new result or table details may have loaded more objects into the cache
  return useMemo(() => {
    const schema: Record<string, string[]> = {};
    for (const [key, objects] of queryClient.getQueriesData<{ name: string }[]>({
      queryKey: ["objects", tab.connectionId, tab.database],
    })) {
      const schemaName = key[3] as string;
      for (const object of objects ?? []) {
        const columns =
          queryClient
            .getQueryData<TableDetails>(keys.details(tab.connectionId, tab.database, schemaName, object.name))
            ?.columns.map((c) => c.name) ?? [];
        schema[`${schemaName}.${object.name}`] = columns;
      }
    }
    return schema;
  }, [tab.connectionId, tab.database, tab.result, details]);
}
