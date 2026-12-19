import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ProjectDialog } from '@/components/project-dialog';
import type { Project } from '@/lib/client/api';
import { keys } from '@stint/client';
import { pend } from './pend';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Returns the requests made, so a test can assert what was sent. */
function serve(initial: { id: string; name: string }[]) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  /* A real server returns the new client on the next GET. Keeping the stub
     static would make the "is it selected?" assertion unfalsifiable — the
     option could never exist, so an empty select would look like correct
     behavior. */
  const clients = [...initial];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = String(url).replace('/api/v1', '');
      if (method !== 'GET') {
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ method, path, body });
        // As the server answers: a new client comes with its sub-clients.
        const created = {
          id: 'new-id',
          subClients: [],
          ...(body as { name: string }),
        };
        if (path === '/clients') {
          clients.push(created);
        }
        return new Response(JSON.stringify(created), { status: 200 });
      }
      if (path.startsWith('/clients')) {
        return new Response(JSON.stringify({ clients }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('ProjectDialog', () => {
  it('creates a client inline and selects it for the project', async () => {
    const calls = serve([]);
    const user = userEvent.setup();
    render(<ProjectDialog open onOpenChange={() => {}} />, { wrapper });

    await user.type(await screen.findByLabelText('Name'), 'Website redesign');
    await user.click(screen.getByRole('button', { name: 'Client' }));
    await user.click(screen.getByRole('menuitem', { name: 'Add a client…' }));

    // The client form replaces the project form — one dialog, not two
    // overlays and two focus traps competing.
    /* Both forms have a field labeled "Name", so this asserts on the
       client form's own control rather than whichever matched first. */
    await user.type(await screen.findByLabelText(/^Name/), 'Northwind');
    await user.click(screen.getByRole('button', { name: 'Add client' }));

    /* The FIRST render back on the project form must already carry the
       selection. Polling for it with waitFor would also pass if the select
       were briefly blank — which is exactly the bug: a user returning to an
       empty Client field having just created one. */
    const back = await screen.findByRole('button', { name: 'Client' });
    expect(back).toHaveTextContent('Northwind');

    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/clients',
      body: { name: 'Northwind' },
    });

    /* Back on the project form with the new client chosen — the whole point
       of creating one from here. Having to reopen a menu and find it would
       make this no better than leaving for /clients. */
    expect(screen.getByRole('button', { name: 'Client' })).toHaveTextContent(
      'Northwind',
    );

    // And the project fields survived the detour.
    expect(screen.getByLabelText('Name')).toHaveValue('Website redesign');
  });

  it('keeps the project when a client is abandoned', async () => {
    const calls = serve([]);
    const user = userEvent.setup();
    render(<ProjectDialog open onOpenChange={() => {}} />, { wrapper });

    await user.type(await screen.findByLabelText('Name'), 'Internal tooling');
    await user.click(screen.getByRole('button', { name: 'Client' }));
    await user.click(screen.getByRole('menuitem', { name: 'Add a client…' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));

    /* Canceling the detour must abandon only the client. Closing the whole
       dialog would lose the project the user was part-way through, which is
       the thing the dialog exists to avoid. */
    await waitFor(() =>
      expect(screen.getByLabelText('Name')).toHaveValue('Internal tooling'),
    );
    expect(calls).toEqual([]);
    expect(screen.getByRole('button', { name: 'Client' })).toHaveTextContent(
      'No client — internal work',
    );
  });
  /* Archive lives in the dialog, not on the row: it is rare, and a row of
     one Edit button is the whole of the list's chrome. */
  describe('archive', () => {
    const PROJECT = {
      id: 'p1',
      name: 'Warehouse dashboard',
      clientId: null,
      hourlyRate: null,
      isBillableDefault: true,
      archivedAt: null,
    } as unknown as Project;

    it('archives an active project and closes', async () => {
      const calls = serve([]);
      const closed = vi.fn();
      const user = userEvent.setup();
      render(<ProjectDialog open onOpenChange={closed} existing={PROJECT} />, {
        wrapper,
      });

      await user.click(await screen.findByRole('button', { name: 'Archive' }));

      await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
      expect(calls).toContainEqual({
        method: 'DELETE',
        path: '/projects/p1',
        body: undefined,
      });
    });
  });

  describe('restore', () => {
    const ARCHIVED = {
      id: 'p1',
      name: 'Warehouse dashboard',
      clientId: 'c1',
      hourlyRate: null,
      isBillableDefault: true,
      archivedAt: '2026-06-30T16:00:00.000Z',
    } as unknown as Project;

    /** Restores ARCHIVED with `active` as the clients the server answers
        as active (unset: not answered yet), and returns the cache. */
    async function restore(
      active?: Array<{ id: string; name: string; subClients: [] }>,
    ) {
      const calls = pend();
      const closed = vi.fn();
      const qc = new QueryClient();
      if (active) qc.setQueryData(keys.clients(), { clients: active });
      qc.setQueryData(keys.projects({ archived: true }), {
        projects: [ARCHIVED],
      });
      qc.setQueryData(keys.projects(), { projects: [] });
      qc.setQueryData(keys.projects({ clientId: 'c2' }), { projects: [] });
      const user = userEvent.setup();
      render(
        <QueryClientProvider client={qc}>
          <ProjectDialog open onOpenChange={closed} existing={ARCHIVED} />
        </QueryClientProvider>,
      );

      await user.click(await screen.findByRole('button', { name: 'Restore' }));

      expect(closed).toHaveBeenCalledWith(false);
      const list = (opts?: { archived?: boolean; clientId?: string }) =>
        qc.getQueryData<{ projects: Project[] }>(keys.projects(opts))?.projects;
      return { calls, list };
    }

    it('returns the project to Active on the press, only where it belongs', async () => {
      const { calls, list } = await restore([
        { id: 'c1', name: 'Northwind', subClients: [] },
      ]);
      expect(list({ archived: true })?.[0]?.archivedAt).toBeNull();
      expect(list()).toMatchObject([{ id: 'p1', archivedAt: null }]);
      // Another client's list is no place for it.
      expect(list({ clientId: 'c2' })).toEqual([]);
      expect(calls).toContainEqual({
        method: 'PATCH',
        path: '/projects/p1',
        body: { archived: false },
      });
    });

    /* GET /projects leaves out a project whose client is archived, so the
       pickers reading the active list must not offer it on the press. */
    it('keeps it out of active lists while its client is archived', async () => {
      const { list } = await restore([]);
      expect(list({ archived: true })?.[0]?.archivedAt).toBeNull();
      expect(list()).toEqual([]);
    });

    /* The clients list is not cached on the screens with Restore, so a press
       before it answers must not read as an archived client. */
    it('lists it when the clients have not answered yet', async () => {
      const { list } = await restore();
      expect(list()).toMatchObject([{ id: 'p1', archivedAt: null }]);
    });
  });
});
