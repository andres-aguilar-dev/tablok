import { QueryClient, useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { t } from "../i18n";
import { api, errorMessage, PASSWORD_REQUIRED } from "./api";

// Metadata doesn't change on its own: it's refreshed manually with the reload button
export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false } },
});

type PasswordRequest = { connectionId: string; resolve: (ok: boolean) => void };

/** Pending password request (shown by PasswordPrompt) */
export const usePasswordRequest = create<{ request: PasswordRequest | null }>(() => ({ request: null }));

/** Prompts that are open or waiting, by connection */
const pending = new Map<string, Promise<boolean>>();
/** Only one prompt is shown at a time: each one waits for the previous to be answered */
let queue: Promise<unknown> = Promise.resolve();

function requestPassword(connectionId: string): Promise<boolean> {
  // Concurrent queries on the same connection share a single prompt
  const existing = pending.get(connectionId);
  if (existing) return existing;
  const promise = queue.then(
    () =>
      new Promise<boolean>((resolve) => {
        usePasswordRequest.setState({
          request: {
            connectionId,
            resolve: (ok) => {
              pending.delete(connectionId);
              usePasswordRequest.setState({ request: null });
              resolve(ok);
            },
          },
        });
      }),
  );
  pending.set(connectionId, promise);
  queue = promise;
  return promise;
}

/** Runs `fn`; if the connection needs a password, asks the user for it and retries */
export async function withPassword<T>(connectionId: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (errorMessage(error) !== PASSWORD_REQUIRED) throw error;
    if (!(await requestPassword(connectionId))) throw new Error(t("lib.passwordRequired"));
    return fn();
  }
}

export const keys = {
  databases: (connectionId: string) => ["databases", connectionId] as const,
  schemas: (connectionId: string, database: string) => ["schemas", connectionId, database] as const,
  objects: (connectionId: string, database: string, schema: string) =>
    ["objects", connectionId, database, schema] as const,
  details: (connectionId: string, database: string, schema: string, table: string) =>
    ["details", connectionId, database, schema, table] as const,
  /** A schema's diagram, already laid out */
  schemaGraph: (connectionId: string, database: string, schema: string) =>
    ["schemaGraph", connectionId, database, schema] as const,
  /** The search text isn't at position 1, where the other keys keep the connection id */
  history: (search: string) => ["history", { search }] as const,
  /** Every saved query: the tree, tabs and dialogs filter them */
  savedQueries: ["savedQueries"] as const,
};

export function useDatabases(connectionId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.databases(connectionId),
    queryFn: () => withPassword(connectionId, () => api.listDatabases(connectionId)),
    enabled,
  });
}

export function useSchemas(connectionId: string, database: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.schemas(connectionId, database),
    queryFn: () => withPassword(connectionId, () => api.listSchemas(connectionId, database)),
    enabled,
  });
}

export function useObjects(connectionId: string, database: string, schema: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.objects(connectionId, database, schema),
    queryFn: () => withPassword(connectionId, () => api.listObjects(connectionId, database, schema)),
    enabled,
  });
}

/** Size of each table of a schema; an error (no permission, no dbstat…) just leaves the sizes out */
export function useTableSizes(connectionId: string, database: string, schema: string, enabled: boolean) {
  return useQuery({
    queryKey: ["tableSizes", connectionId, database, schema] as const,
    queryFn: () => withPassword(connectionId, () => api.tableSizes(connectionId, database, schema)),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

export function useTableStorage(connectionId: string, database: string, schema: string, table: string) {
  return useQuery({
    queryKey: ["tableStorage", connectionId, database, schema, table] as const,
    queryFn: () => withPassword(connectionId, () => api.tableStorage(connectionId, database, schema, table)),
    retry: false,
  });
}

export function fetchDetails(connectionId: string, database: string, schema: string, table: string) {
  return queryClient.fetchQuery({
    queryKey: keys.details(connectionId, database, schema, table),
    queryFn: () => withPassword(connectionId, () => api.tableDetails(connectionId, database, schema, table)),
  });
}

export function useDetails(connectionId: string, database: string, target: { schema: string; table: string } | null) {
  return useQuery({
    queryKey: keys.details(connectionId, database, target?.schema ?? "", target?.table ?? ""),
    queryFn: () =>
      withPassword(connectionId, () => api.tableDetails(connectionId, database, target!.schema, target!.table)),
    enabled: target !== null,
  });
}

/** Query history (newest first), refreshed after every recorded run */
export function useHistory(search: string) {
  return useQuery({
    queryKey: keys.history(search),
    queryFn: () => api.listHistory(search.trim() || null),
  });
}

export const invalidateHistory = () => queryClient.invalidateQueries({ queryKey: ["history"] });

const savedQueriesQuery = { queryKey: keys.savedQueries, queryFn: () => api.listSavedQueries(null) };

/** Saved queries of a connection (all of them without one), by name */
export function useSavedQueries(connectionId?: string) {
  return useQuery({
    ...savedQueriesQuery,
    select: (queries) => (connectionId ? queries.filter((q) => q.connectionId === connectionId) : queries),
  });
}

/** Saved queries, from the cache when they're loaded */
export const fetchSavedQueries = () => queryClient.fetchQuery(savedQueriesQuery);

export const invalidateSavedQueries = () => queryClient.invalidateQueries({ queryKey: keys.savedQueries });
