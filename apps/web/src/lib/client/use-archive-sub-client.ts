'use client';

import type { QueryClient } from '@tanstack/react-query';
import { api, type Client, type SubClient } from './api';
import {
  useOptimisticMutation,
  keys,
  invalidateEntryData,
} from '@stint/client';

/* As a client's: archiving or restoring moves the sub-client's rate in or
   out of every rollup, and its projects in or out of every picker. */
export const invalidateSubClients = (qc: QueryClient) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: keys.clients() }),
    qc.invalidateQueries({ queryKey: keys.projects() }),
    invalidateEntryData(qc),
  ]);

/**
 * An archive's or a restore's prediction for one cached list under
 * `keys.clients()`. Every client list holds its archived sub-clients too,
 * so the row is marked where it is and never leaves.
 */
function predict(current: unknown, id: string, archivedAt: string | null) {
  if (
    typeof current !== 'object' ||
    current === null ||
    !('clients' in current)
  )
    return current;
  return {
    ...current,
    clients: (current as { clients: Client[] }).clients.map((c) => ({
      ...c,
      subClients: c.subClients.map((s) =>
        s.id === id ? { ...s, archivedAt } : s,
      ),
    })),
  };
}

/** Archives a sub-client by id: predicted, so its band folds to Archived on
    the press, and a refusal puts it back while the notice says why. */
export function useArchiveSubClient() {
  return useOptimisticMutation<string, unknown, unknown>({
    queryKey: () => keys.clients(),
    mutationFn: (id) => api.archiveSubClient(id),
    predict: (current, id) => predict(current, id, new Date().toISOString()),
    invalidate: invalidateSubClients,
  });
}

/** Restores a sub-client, predicted the same way. */
export function useRestoreSubClient() {
  return useOptimisticMutation<SubClient, unknown, unknown>({
    queryKey: () => keys.clients(),
    mutationFn: (subClient) => api.restoreSubClient(subClient.id),
    predict: (current, subClient) => predict(current, subClient.id, null),
    invalidate: invalidateSubClients,
  });
}
