import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { IncludedName } from './api.ts';

/**
 * Every cache key in one place.
 *
 * React Query matches a key by prefix, so `['clients']` invalidates every
 * variant under it — but only if the variants agree on their shape. Two
 * spellings of the same query (`['clients','withArchived']` and
 * `['clients',{archived:true}]`) are separate cache entries that one
 * invalidation can still miss, so the options object is the single shape.
 */
export const keys = {
  /** Per zone, since "today" is the zone's: a move fetches the new one. */
  summary: (tz?: string) =>
    tz ? (['summary', tz] as const) : (['summary'] as const),
  entries: (opts?: { from: string; to?: string }) =>
    opts ? (['entries', opts] as const) : (['entries'] as const),
  entry: (id: string) => ['entries', id] as const,
  stats: (tz?: string) =>
    tz ? (['stats', tz] as const) : (['stats'] as const),
  calendar: (weekStart?: string, tz?: string) =>
    weekStart
      ? (['calendar', weekStart, tz] as const)
      : (['calendar'] as const),
  clients: (opts?: { archived?: boolean; scale?: boolean }) =>
    opts ? (['clients', opts] as const) : (['clients'] as const),
  projects: (opts?: { archived?: boolean; clientId?: string }) =>
    opts ? (['projects', opts] as const) : (['projects'] as const),
  taskNames: (opts?: { projectId?: string | null }) =>
    opts ? (['task-names', opts] as const) : (['task-names'] as const),
  /** The date a client reads as billed elsewhere through; with `asked`,
      what setting it to that date would change. */
  billedElsewhere: (clientId?: string, asked?: { through: string | null }) =>
    asked
      ? (['billed-elsewhere', clientId, asked] as const)
      : clientId
        ? (['billed-elsewhere', clientId] as const)
        : (['billed-elsewhere'] as const),
  account: () => ['account'] as const,
  billing: () => ['billing'] as const,
  /** The Supabase session, which sign-out ends. */
  session: () => ['session'] as const,
  invoices: () => ['invoices'] as const,
  invoice: (id: string | null | undefined) => ['invoices', id] as const,
  /** Keyed on everything that decides the lines, so a stale answer is
      never read as current. No argument is every preview. */
  invoicePreview: (body?: object) =>
    body
      ? (['invoice-preview', body] as const)
      : (['invoice-preview'] as const),
  expenses: () => ['expenses'] as const,
  settings: () => ['settings'] as const,
  paymentProfiles: () => ['payment-profiles'] as const,
  connectedApps: () => ['connected-apps'] as const,
  /** A mutation key, not a query: a press that creates an entry under the
      id it sends, so a screen can find the ones still waiting. */
  createsEntry: () => ['creates-entry'] as const,
};

/**
 * Whether a cached list under `keys.clients()` or `keys.projects()` holds
 * archived rows too. An archive's prediction drops the row from every other
 * list and leaves these alone.
 */
export function listsArchived(key: QueryKey): boolean {
  const opts = key[1];
  return typeof opts === 'object' && opts !== null && 'archived' in opts
    ? opts.archived === true
    : false;
}

/**
 * An archive's prediction for one cached list under `keys.clients()` or
 * `keys.projects()` (`rows` names which): the row leaves a list of active
 * rows, and is marked archived in a list that holds archived rows too —
 * so a screen reading that list, such as Clients, hides it at once as well.
 */
export function predictArchive(
  rows: 'clients' | 'projects',
  id: string,
  current: unknown,
  key: QueryKey,
): unknown {
  if (typeof current !== 'object' || current === null || !(rows in current))
    return current;
  const list = (current as Record<typeof rows, Array<{ id: string }>>)[rows];
  return {
    ...current,
    [rows]: listsArchived(key)
      ? list.map((r) =>
          r.id === id ? { ...r, archivedAt: new Date().toISOString() } : r,
        )
      : list.filter((r) => r.id !== id),
  };
}

/**
 * A restore's prediction, the reverse of `predictArchive`: the row is marked
 * active in a list that holds archived rows, and joins a list of active rows
 * it belongs in. `listed` false keeps it out of active lists, as the server
 * does a project whose client is archived.
 */
export function predictRestore(
  rows: 'clients' | 'projects',
  row: { id: string; clientId?: string | null },
  current: unknown,
  key: QueryKey,
  listed = true,
): unknown {
  if (typeof current !== 'object' || current === null || !(rows in current))
    return current;
  const restored = { ...row, archivedAt: null };
  const list = (current as Record<typeof rows, Array<{ id: string }>>)[rows];
  if (listsArchived(key))
    return {
      ...current,
      [rows]: list.map((r) => (r.id === row.id ? restored : r)),
    };
  const opts = key[1] as { clientId?: string } | undefined;
  const belongs = !opts?.clientId || opts.clientId === row.clientId;
  return listed && belongs && !list.some((r) => r.id === row.id)
    ? { ...current, [rows]: [...list, restored] }
    : current;
}

/**
 * A saved project's prediction for one cached list under `keys.projects()`:
 * added if new, replaced if not, and dropped from a list filtered to a
 * client it no longer belongs to.
 */
export function predictSave(
  project: { id: string; clientId: string | null },
  current: unknown,
  key: QueryKey,
): unknown {
  if (
    typeof current !== 'object' ||
    current === null ||
    !('projects' in current)
  )
    return current;
  const list = (current as { projects: Array<{ id: string }> }).projects;
  const rest = list.filter((p) => p.id !== project.id);
  const opts = key[1] as { clientId?: string } | undefined;
  const belongs = !opts?.clientId || opts.clientId === project.clientId;
  return {
    ...current,
    projects: !belongs
      ? rest
      : list.length === rest.length
        ? [...list, project]
        : list.map((p) => (p.id === project.id ? project : p)),
  };
}

/**
 * Everything derived from time entries.
 *
 * A timer stop, an edited entry, a generated invoice and an inbox action all
 * change the same underlying rows, and each of the four views reads them
 * differently — so any one of them refreshed alone disagrees with the rest.
 */
export function invalidateEntryData(
  queryClient: QueryClient,
  /** What the press's answer already brought (`include`), left alone. */
  settled: readonly IncludedName[] = [],
) {
  const unless = (name: IncludedName, queryKey: QueryKey) =>
    settled.includes(name) ? null : queryClient.invalidateQueries({ queryKey });
  return Promise.all([
    unless('summary', keys.summary()),
    queryClient.invalidateQueries({ queryKey: keys.entries() }),
    unless('stats', keys.stats()),
    queryClient.invalidateQueries({ queryKey: keys.calendar() }),
    /* Starting a timer or saving an entry mints a task name, so a list held
       from before it is one suggestion short of what the user just typed. */
    queryClient.invalidateQueries({ queryKey: keys.taskNames() }),
  ]);
}

/**
 * While a timer runs, the figures it moves refresh on the timer's own beat.
 *
 * `/summary` refetches each minute while a timer runs, pauses in a hidden
 * tab and refetches on focus (`use-timer.ts`). Riding that one schedule keeps
 * Earned, Unbilled and Today's rows on the same minute as the timer, and
 * quiet whenever it is. Only a fetched answer counts: the first load already
 * fetches everything, and a prediction (`manual`) is the press's to refresh.
 * A write in flight skips the beat: a refetch landing before the server has
 * it would put the old row back over the prediction (Principle VI), and the
 * write's own settle refetches anyway.
 *
 * Returns the unsubscribe.
 */
export function followRunningTimer(queryClient: QueryClient) {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (event.action.manual) return;
    const { queryKey, state } = event.query;
    if (queryKey[0] !== keys.summary()[0] || state.dataUpdateCount < 2) return;
    if (!(state.data as { running?: unknown } | undefined)?.running) return;
    if (queryClient.isMutating() > 0) return;
    void queryClient.invalidateQueries({ queryKey: keys.stats() });
    void queryClient.invalidateQueries({ queryKey: keys.entries() });
  });
}

/**
 * The server said the running timer changed, from any client: a phone's
 * push or a browser's broadcast. The message says only that, so this asks
 * the server for the timer and what it moves. A press in flight skips it:
 * a refetch landing before the server has the press would put the old
 * timer back over its prediction, and the press refetches when it settles
 * (`followRunningTimer`'s rule).
 */
export function onTimerChanged(queryClient: QueryClient) {
  if (queryClient.isMutating() > 0) return;
  return invalidateEntryData(queryClient);
}
