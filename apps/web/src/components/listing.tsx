'use client';

import { useState } from 'react';
import { Loader } from './loader';
import { useHydrated } from '@/lib/client/use-hydrated';
import { ApiError } from '@/lib/client/api';

/**
 * The message standing in for rows: nothing to show, or a failure. Loading is
 * `Loader`'s.
 *
 * `tight` is the in-page variant — today's entries sit under a heading that
 * already has space above it, where a list filling its own panel does not.
 */
export function Empty({
  tight = false,
  children,
}: {
  tight?: boolean;
  children: React.ReactNode;
}) {
  return (
    <p
      className={`px-4 text-center type-support text-subtle ${
        tight ? 'py-8' : 'py-10'
      }`}
    >
      {children}
    </p>
  );
}

/** What `Listing` reads off a query. */
export type Query<T> = {
  data: T | undefined;
  error: unknown;
  isLoading: boolean;
  errorUpdateCount?: number;
};
type DataOf<Q> = Q extends { data: infer D } ? Exclude<D, undefined> : never;
type Loaded<Q> = Q extends readonly Query<unknown>[]
  ? { -readonly [K in keyof Q]: DataOf<Q[K]> }
  : DataOf<Q>;

/** The last failure shown, and which query it came from. */
export type Standing = { at: number; error: unknown } | undefined;

export type ListingState = 'loading' | 'error' | 'missing' | 'empty' | 'data';

/**
 * What a region shows, and the failure that stands after this render. The
 * returned `standing` is the one passed in, by identity, when it holds.
 *
 * `empty` and `missing` say whether the region has a message for each.
 */
export function listingState(
  queries: readonly Query<unknown>[],
  also: readonly Query<unknown>[],
  standing: Standing,
  {
    hydrated,
    empty,
    missing,
  }: { hydrated: boolean; empty: boolean; missing: boolean },
): { state: ListingState; standing: Standing } {
  /* A 401 has already sent the browser to `/signin`. Reporting a failure over
     the top of a navigation in flight tells the user something is broken when
     nothing is. */
  const leaving = queries.some(
    (q) => q.error instanceof ApiError && q.error.isUnauthorized,
  );
  /* An `also` query that has failed once is not waited for again: a reader
     mounting in the region refetches it, putting it back to pending, and
     the loader in the region's place would remount that reader, forever. */
  const waiting =
    queries.some(pending) ||
    also.some((q) => !q.errorUpdateCount && pending(q));
  const next = waiting || leaving ? standing : settle(queries, standing);
  const error = waiting ? errorWhileWaiting(queries, next) : next?.error;

  const state = ((): ListingState => {
    if (!hydrated || leaving || (waiting && error == null)) return 'loading';
    if (error != null)
      return missing && isNotFound(error) ? 'missing' : 'error';
    if (empty && isEmpty(queries[0]!.data)) return 'empty';
    return 'data';
  })();
  return { state, standing: next };
}

/* No data and no error is a wait, whether or not a fetch is in flight:
   while the kept cache is restored a query is pending without fetching. */
const pending = (q: Query<unknown>) =>
  q.isLoading || (q.data === undefined && q.error == null);

/** With nothing pending, the failure is the first query without data. Data
 *  the user can still read beats an error message in its place: a failed
 *  refetch would otherwise replace a form mid-edit and take the unsent text
 *  with it. */
function settle(queries: readonly Query<unknown>[], standing: Standing) {
  const at = queries.findIndex((q) => q.data === undefined);
  const failed = queries[at];
  if (failed?.error === standing?.error) return standing;
  return failed && { at, error: failed.error };
}

/** React Query puts a failed query with no data back to pending while it
 *  refetches, as it does when a second reader mounts, so the last error
 *  stands until that query answers. */
function errorWhileWaiting(
  queries: readonly Query<unknown>[],
  standing: Standing,
) {
  const refetching = standing && queries[standing.at];
  if (refetching?.data !== undefined) return null;
  return refetching?.error ?? standing?.error;
}

const isNotFound = (error: unknown) =>
  error instanceof ApiError && error.status === 404;

/** An empty array is the only "nothing" a `Listing` decides on its own. */
function isEmpty(data: unknown) {
  return Array.isArray(data) && data.length === 0;
}

/**
 * A region's non-answers, then its data. The failure message is neutral,
 * never red: a list that could not load is a condition, and the answer is to
 * try again.
 *
 * Given several queries, the region renders only once every one of them has
 * data, and its children get them as a tuple: a region paints once, with all
 * of it, never with a `?? []` standing in for a query still on its way.
 *
 * `also` is what the region shows if it answers: waited for until it first
 * fails, so it paints with the rest, but a failure there leaves the region to
 * render without it rather than blanking it.
 *
 * `empty` is the message for data that arrived and holds nothing — omit it
 * where the record is a single object, which is never empty, only missing.
 * With several queries, it reads the first.
 *
 * Until hydration is done the server's loader stands, since the server never
 * holds the browser's kept cache.
 */
export function Listing<
  const Q extends Query<unknown> | readonly Query<unknown>[],
>({
  query,
  also = [],
  empty,
  missing,
  tight = false,
  children,
}: {
  query: Q;
  also?: readonly Query<unknown>[];
  empty?: React.ReactNode;
  /** What a 404 says, where the screen is about one record. */
  missing?: React.ReactNode;
  tight?: boolean;
  children: (data: Loaded<Q>) => React.ReactNode;
}) {
  const queries: readonly Query<unknown>[] = Array.isArray(query)
    ? query
    : [query as Query<unknown>];
  const hydrated = useHydrated();
  const [standing, setStanding] = useState<Standing>();
  const next = listingState(queries, also, standing, {
    hydrated,
    empty: empty !== undefined,
    missing: missing !== undefined,
  });
  if (next.standing !== standing) setStanding(next.standing);

  switch (next.state) {
    case 'loading':
      return <Loader tight={tight} />;
    case 'missing':
      return <Empty tight={tight}>{missing}</Empty>;
    case 'error':
      return <Empty tight={tight}>Couldn’t load this. Try again.</Empty>;
    case 'empty':
      return <Empty tight={tight}>{empty}</Empty>;
    case 'data':
      return (
        <>
          {children(
            (Array.isArray(query)
              ? queries.map((q) => q.data)
              : queries[0]!.data) as Loaded<Q>,
          )}
        </>
      );
  }
}

/**
 * Whether every query has its data, for a figure in a page's header: the
 * header's title and tabs are its frame and paint at once, but a figure
 * there waits with the content rather than reading 0 first. It renders what
 * the server did until hydration, as `Listing` does.
 */
export function useLoaded(...queries: Query<unknown>[]) {
  return useHydrated() && queries.every((q) => q.data !== undefined);
}
