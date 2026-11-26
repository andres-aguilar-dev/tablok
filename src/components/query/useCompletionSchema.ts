import { useMemo } from "react";

import type { TableDetails } from "../../api/api";
import { keys, queryClient } from "../../api/queries";
import type { Tab } from "../../stores/workspace";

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
