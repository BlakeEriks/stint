import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  Listing,
  listingState,
  type ListingState,
  type Query,
  type Standing,
} from '@/components/listing';
import { ApiError } from '@/lib/client/api';

const error = (status: number, code: string) =>
  new ApiError(status, { code, message: 'nope' });
const failure = error(500, 'UNKNOWN');
const unauthorized = error(401, 'UNAUTHORIZED');
const notFound = error(404, 'NOT_FOUND');

const query = <T,>(over: Partial<Query<T>>): Query<T> => ({
  data: undefined,
  error: null,
  isLoading: false,
  errorUpdateCount: 0,
  ...over,
});

const loading = query({ isLoading: true });
const rows = query({ data: ['a'] });
const shown = { at: 0, error: failure };

type Case = {
  name: string;
  queries: Query<unknown>[];
  also?: Query<unknown>[];
  standing?: Standing;
  hydrated?: boolean;
  empty?: boolean;
  missing?: boolean;
  state: ListingState;
  /** The failure standing after: omitted, it is the one passed in. */
  next?: Standing;
};

describe('listingState', () => {
  it.each<Case>([
    {
      name: 'waits until hydrated',
      queries: [rows],
      hydrated: false,
      state: 'loading',
    },
    { name: 'shows the data', queries: [rows], state: 'data' },
    { name: 'waits on a pending query', queries: [loading], state: 'loading' },
    /* While the kept cache is restored, a query is pending without fetching. */
    {
      name: 'waits on a query with neither data nor error',
      queries: [query({})],
      state: 'loading',
    },
    {
      name: 'stays on the loader through the 401 redirect',
      queries: [query({ error: unauthorized })],
      state: 'loading',
    },
    {
      name: 'stays on the loader when any query is a 401',
      queries: [rows, query({ error: unauthorized })],
      state: 'loading',
    },
    {
      name: 'fails',
      queries: [query({ error: failure })],
      state: 'error',
      next: shown,
    },
    {
      name: 'fails when any query fails',
      queries: [rows, query({ error: failure })],
      state: 'error',
      next: { at: 1, error: failure },
    },
    {
      name: 'says a 404 is missing',
      queries: [query({ error: notFound })],
      missing: true,
      state: 'missing',
      next: { at: 0, error: notFound },
    },
    {
      name: 'fails a 404 with no missing message',
      queries: [query({ error: notFound })],
      state: 'error',
      next: { at: 0, error: notFound },
    },
    {
      name: 'keeps the data through a failed refetch',
      queries: [query({ data: ['a'], error: failure })],
      state: 'data',
    },
    {
      name: 'keeps the region through one query’s failed refetch',
      queries: [rows, query({ data: 1, error: failure })],
      state: 'data',
    },
    {
      name: 'says an empty list is empty',
      queries: [query({ data: [] })],
      empty: true,
      state: 'empty',
    },
    {
      name: 'shows an empty list with no empty message',
      queries: [query({ data: [] })],
      state: 'data',
    },
    {
      name: 'waits until every query has data',
      queries: [rows, loading],
      state: 'loading',
    },
    {
      name: 'waits for an also query',
      queries: [rows],
      also: [query({})],
      state: 'loading',
    },
    {
      name: 'shows the region without a failed also query',
      queries: [rows],
      also: [query({ error: failure })],
      state: 'data',
    },
    /* A reader mounting in the region refetches the failed query, back to
       pending; waiting again would remount that reader, forever. */
    {
      name: 'does not wait again for an also query that failed',
      queries: [rows],
      also: [query({ isLoading: true, errorUpdateCount: 1 })],
      state: 'data',
    },
    /* A second reader mounting refetches the failed query, back to pending. */
    {
      name: 'keeps its failure up while that query refetches',
      queries: [loading],
      standing: shown,
      state: 'error',
    },
    {
      name: 'drops the failure once that query answers',
      queries: [rows],
      standing: shown,
      state: 'data',
      next: undefined,
    },
    {
      name: 'drops a recovered failure while another query loads',
      queries: [rows, loading],
      standing: shown,
      state: 'loading',
    },
  ])('$name', (c) => {
    const result = listingState(c.queries, c.also ?? [], c.standing, {
      hydrated: c.hydrated ?? true,
      empty: c.empty ?? false,
      missing: c.missing ?? false,
    });
    expect(result.state).toBe(c.state);
    expect(result.standing).toEqual('next' in c ? c.next : c.standing);
  });
});

describe('Listing', () => {
  /* The server has no cache, so it renders the loader; the browser may have
     restored the region's data before it hydrates. Hydration must match the
     server, and the data follows at once. */
  it('hydrates as the server rendered it, then paints the kept data', async () => {
    const server = render(
      <Listing query={loading}>{() => <p>rows</p>}</Listing>,
    );
    const html = server.container.innerHTML;
    server.unmount();

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.append(container);
    const mismatch = vi.fn();
    render(<Listing query={rows}>{() => <p>rows</p>}</Listing>, {
      container,
      hydrate: true,
      onRecoverableError: mismatch,
    });
    expect(await screen.findByText('rows')).toBeInTheDocument();
    expect(mismatch).not.toHaveBeenCalled();
  });

  it('keeps its failure up while the failed query refetches', () => {
    const list = (q: Query<string[]>) => (
      <Listing query={q}>{(r) => <p>{r.length} rows</p>}</Listing>
    );
    const { rerender } = render(list(query({ error: failure })));
    rerender(list(query({ isLoading: true })));
    expect(screen.getByText(/couldn.t load/i)).toBeInTheDocument();

    rerender(list(query({ data: ['a'] })));
    expect(screen.getByText('1 rows')).toBeInTheDocument();
  });

  it('renders the region once, with every query’s data', () => {
    render(
      <Listing query={[query({ data: ['a', 'b'] }), query({ data: 3 })]}>
        {([r, n]) => (
          <p>
            {r.length} rows, {n}
          </p>
        )}
      </Listing>,
    );
    expect(screen.getByText('2 rows, 3')).toBeInTheDocument();
  });
});
