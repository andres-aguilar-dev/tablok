import { QueryClient, useQuery } from "@tanstack/react-query";
import { create } from "zustand";

import { api, errorMessage, PASSWORD_REQUIRED } from "./api";

// La metadata no cambia sola: se refresca a mano con el botón de recargar
export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false } },
});

type PasswordRequest = { connectionId: string; resolve: (ok: boolean) => void };

/** Pedido de contraseña en curso (lo muestra PasswordPrompt) */
export const usePasswordRequest = create<{ request: PasswordRequest | null }>(() => ({ request: null }));

let pending: { connectionId: string; promise: Promise<boolean> } | null = null;

function requestPassword(connectionId: string): Promise<boolean> {
  // Varias consultas a la vez sobre la misma conexión comparten el mismo aviso
  if (pending?.connectionId === connectionId) return pending.promise;
  const promise = new Promise<boolean>((resolve) => {
    usePasswordRequest.setState({
      request: {
        connectionId,
        resolve: (ok) => {
          pending = null;
          usePasswordRequest.setState({ request: null });
          resolve(ok);
        },
      },
    });
  });
  pending = { connectionId, promise };
  return promise;
}

/** Ejecuta `fn`; si la conexión pide contraseña, la pide al usuario y reintenta */
export async function withPassword<T>(connectionId: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (errorMessage(error) !== PASSWORD_REQUIRED) throw error;
    if (!(await requestPassword(connectionId))) throw new Error("Se necesita la contraseña para conectar");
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

export function fetchDetails(connectionId: string, database: string, schema: string, table: string) {
  return queryClient.fetchQuery({
    queryKey: keys.details(connectionId, database, schema, table),
    queryFn: () => withPassword(connectionId, () => api.tableDetails(connectionId, database, schema, table)),
  });
}

export function useDetails(
  connectionId: string,
  database: string,
  target: { schema: string; table: string } | null,
) {
  return useQuery({
    queryKey: keys.details(connectionId, database, target?.schema ?? "", target?.table ?? ""),
    queryFn: () =>
      withPassword(connectionId, () => api.tableDetails(connectionId, database, target!.schema, target!.table)),
    enabled: target !== null,
  });
}
