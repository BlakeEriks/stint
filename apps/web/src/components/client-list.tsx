'use client';

import { useMemo, useState } from 'react';
import { useDialog } from '@/lib/client/use-dialog';
import { useQuery } from '@tanstack/react-query';
import { ArchiveRestore, ChevronRight, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api, type Client, type Expense, type Project } from '@/lib/client/api';
import { useAllProjects } from '@/lib/client/use-project-colors';
import { Listing } from './listing';
import { Page, UNDER_TITLE_BAR } from './page';
import { Pip } from './home-shell';
import { ClientDialog } from './client-dialog';
import { ProjectDialog } from './project-dialog';
import { ClientExpenses } from './client-expenses';
import { ExpenseDialog } from './expense-dialog';
import { keys } from '@stint/client';
import { rowBleed, rowButton } from './row-button';
import { BILLING_PERIOD_LABELS } from '@stint/core';
import { ProjectRate, rateLabel } from './project-rate';
import { useRestoreClient } from '@/lib/client/use-archive-client';
import { useRestoreProject } from '@/lib/client/use-restore-project';
import { useMediaQuery } from '@/lib/client/use-media-query';

/**
 * Every client as a group of its projects and the expenses it owes back,
 * flat on the panel — the one place all three are managed, and the only
 * screen that reaches a project with no client.
 *
 * It is for editing, not reporting: what is owed and how many hours went in
 * belong to a reports screen. Every action is the Edit on the thing it
 * changes, opening a dialog; a project or an expense is added from the
 * heading of the client it belongs to. Each client's heading pins under the
 * frame's title bar as the list scrolls, so the rows in view always say
 * whose they are. Archived clients wait below the active ones in a collapsed
 * section whose count stays visible, so nothing looks deleted, and a client's
 * archived projects fold the same way under its active ones; each archived
 * row restores in one press. `Screens/Clients` shows each state.
 */
export function ClientList() {
  /* `null` is a new project for no client; a string, for that client. */
  const [creating, setCreating] = useState<string | null | undefined>();
  const editing = useDialog<Project>();
  const editingClient = useDialog<Client>();
  const addingExpense = useDialog<Client>();
  const [addingClient, setAddingClient] = useState(false);

  const clientQuery = useQuery({
    queryKey: keys.clients({ archived: true }),
    /* Archived clients too: otherwise their projects would fall into
       "No client", which would be a lie. */
    queryFn: () => api.clients({ includeArchived: true }),
  });
  const projectQuery = useAllProjects();
  const settings = useQuery({
    queryKey: keys.settings(),
    queryFn: () => api.settings(),
  });
  const defaultRate = settings.data?.defaultHourlyRate ?? null;
  /* One read for every client: recurring, waiting, and on an unpaid invoice. */
  const expenses = useQuery({
    queryKey: keys.expenses(),
    queryFn: () => api.expenses(),
  });
  const expenseData = expenses.data;
  const expensesOf = useMemo(() => {
    const by = new Map<string, Expense[]>();
    for (const e of expenseData?.expenses ?? [])
      by.set(e.clientId, [...(by.get(e.clientId) ?? []), e]);
    return by;
  }, [expenseData]);

  const restoreClient = useRestoreClient();
  const restoreProject = useRestoreProject(
    clientQuery.data?.clients.filter((c) => !c.archivedAt),
  );

  const groups = useMemo(
    () =>
      clientQuery.data && projectQuery.data
        ? group(projectQuery.data.projects, clientQuery.data.clients)
        : undefined,
    [clientQuery.data, projectQuery.data],
  );

  return (
    <Page
      title="Clients"
      actions={
        <Button onClick={() => setAddingClient(true)}>
          <Plus aria-hidden strokeWidth={2.25} />
          Add client
        </Button>
      }
    >
      <Listing
        query={{
          data: groups,
          error: clientQuery.error ?? projectQuery.error,
          isLoading: clientQuery.isLoading || projectQuery.isLoading,
        }}
        also={[settings, expenses]}
        empty="Who's paying you? Add a client and what you charge them."
      >
        {(shown) => {
          const row = (project: Project, client: Client | null) => (
            <Row
              key={project.id}
              project={project}
              client={client}
              defaultRate={defaultRate}
              onEdit={() => editing.show(project)}
              onRestore={() => restoreProject.mutate(project)}
            />
          );
          const render = (g: Group) => (
            <ClientGroup
              key={g.client?.id ?? '__none__'}
              client={g.client}
              defaultRate={defaultRate}
              onEditClient={editingClient.show}
              onRestoreClient={restoreClient.mutate}
              onAdd={() => setCreating(g.client?.id ?? null)}
              onAddExpense={() => g.client && addingExpense.show(g.client)}
              expenses={
                g.client ? (
                  <ClientExpenses
                    client={g.client}
                    expenses={expensesOf.get(g.client.id) ?? []}
                  />
                ) : null
              }
              folded={
                // Under an archived client the whole group is already behind
                // Archived, so its projects stay as they are.
                g.client?.archivedAt
                  ? []
                  : g.projects
                      .filter((p) => p.archivedAt != null)
                      .map((p) => row(p, g.client))
              }
            >
              {g.projects
                .filter((p) => g.client?.archivedAt || p.archivedAt == null)
                .map((p) => row(p, g.client))}
            </ClientGroup>
          );
          const archived = shown.filter((g) => g.client?.archivedAt);
          return (
            <div>
              {shown.filter((g) => !g.client?.archivedAt).map(render)}
              <ArchivedFold
                count={archived.length}
                className="border-t border-edge-subtle pt-2"
              >
                {archived.map(render)}
              </ArchivedFold>
            </div>
          );
        }}
      </Listing>

      <ProjectDialog
        open={creating !== undefined}
        onOpenChange={(open) => !open && setCreating(undefined)}
        defaultClientId={creating}
      />
      <ProjectDialog
        open={editing.open}
        onOpenChange={editing.onOpenChange}
        existing={editing.subject}
      />
      {addingExpense.subject ? (
        <ExpenseDialog
          open={addingExpense.open}
          onOpenChange={addingExpense.onOpenChange}
          client={addingExpense.subject}
        />
      ) : null}
      {editingClient.subject ? (
        <ClientDialog
          open={editingClient.open}
          onOpenChange={editingClient.onOpenChange}
          client={editingClient.subject}
        />
      ) : null}
      <ClientDialog open={addingClient} onOpenChange={setAddingClient} />
    </Page>
  );
}

function clientSummary(client: Client | null, defaultRate: number | null) {
  if (!client) return 'Not assigned to a client';
  return [
    clientRate(client, defaultRate),
    // Like the rate: an archived client bills nothing new.
    client.billingSchedule && client.archivedAt == null
      ? `Billed ${BILLING_PERIOD_LABELS[client.billingSchedule.period].toLowerCase()}`
      : null,
    client.email,
  ]
    .filter(Boolean)
    .join(' · ');
}

function clientRate(client: Client, defaultRate: number | null) {
  /* An archived client bills nothing new, so no rate. */
  if (client.archivedAt != null) return null;
  if (client.hourlyRate != null) return rateLabel(client.hourlyRate, client);
  if (defaultRate != null) return `${rateLabel(defaultRate, client)} · default`;
  return 'No rate';
}

const SM = '(width >= 40rem)';

function ClientAdds({
  client,
  onAdd,
  onAddExpense,
}: {
  client: Client | null;
  onAdd: () => void;
  onAddExpense: () => void;
}) {
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={onAdd}
        aria-label={
          client ? `Project for ${client.name}` : 'Project with no client'
        }
        className="text-muted"
      >
        <Plus aria-hidden strokeWidth={2.25} />
        Project
      </Button>
      {client ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={onAddExpense}
          aria-label={`Expense for ${client.name}`}
          className="text-muted"
        >
          <Plus aria-hidden strokeWidth={2.25} />
          Expense
        </Button>
      ) : null}
    </>
  );
}

/**
 * One client and its projects, a region of the panel: a heading, then rows
 * indented to its name, so the belonging is drawn rather than labeled — no
 * "Projects" subheader. The heading pins under the frame's title bar while
 * its rows scroll, and holds the actions on the client: a project or an expense is
 * added from it, where there is room. On a phone the two adds sit under the
 * rows instead, since the heading there has width only for the name.
 *
 * "No client" is a grouping, not a record: muted, with no rate, no
 * expenses and no Edit. Nor is it "Internal work" — null also covers work
 * not yet assigned to a client and speculative work, and only
 * `isBillableDefault` tells them apart.
 */
function ClientGroup({
  client,
  defaultRate,
  onEditClient,
  onRestoreClient,
  onAdd,
  onAddExpense,
  expenses,
  folded,
  children,
}: {
  client: Client | null;
  defaultRate: number | null;
  onEditClient: (client: Client) => void;
  onRestoreClient: (client: Client) => void;
  onAdd: () => void;
  onAddExpense: () => void;
  /** The client's Expenses, below its projects. "No client" has none: an
   *  expense is always some client's to pay back. */
  expenses: React.ReactNode;
  /** The client's archived projects, folded under its active ones so a long
   *  history never pushes the next client down. */
  folded: React.ReactNode[];
  children: React.ReactNode[];
}) {
  const archived = client?.archivedAt != null;
  const inHeading = useMediaQuery(SM);
  /* An archived client bills nothing new, so nothing is added to it until
     it is restored. */
  const adds = archived ? null : (
    <ClientAdds client={client} onAdd={onAdd} onAddExpense={onAddExpense} />
  );
  return (
    <section className="border-t border-edge-subtle first:border-t-0">
      {/* `-mx-2 px-2`: the heading paints as wide as a row's highlight
          (`rowBleed`), so a hovered row scrolling under it never shows a
          corner past its edge. The content keeps the column. */}
      <div
        className={`-mx-2 flex items-start gap-3 bg-surface-primary px-2 pt-3 pb-2 sm:sticky sm:z-10 ${UNDER_TITLE_BAR}`}
      >
        {/* A flex box, not bare inline: the dot sizes itself only as a flex
            or block item. */}
        <span className="flex pt-[7px]">
          <Pip color={client?.color} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2
              className={`truncate type-heading ${client && !archived ? 'text-strong' : 'text-muted'}`}
            >
              {client ? client.name : 'No client'}
            </h2>
            {archived ? (
              <span className="flex-none type-badge text-subtle">Archived</span>
            ) : null}
          </div>
          <p className="truncate type-support text-subtle">
            {clientSummary(client, defaultRate)}
          </p>
        </div>
        {/* `-mr-2`: the last ghost's padding, so its glyph ends where the
            rows' pencils do. */}
        <div className="-mr-2 flex flex-none gap-0.5">
          {inHeading ? adds : null}
          {client && archived ? (
            <RestoreButton
              name={client.name}
              onRestore={() => onRestoreClient(client)}
            />
          ) : null}
          {client ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onEditClient(client)}
              aria-label={`Edit ${client.name}`}
              className="flex-none"
            >
              <Pencil aria-hidden strokeWidth={1.75} />
              {/* The pencil alone on a phone, where the name needs the width;
                  the button's aria-label names it either way. */}
              <span className="max-sm:hidden">Edit</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Rows start where the client's name does — the 9px pip and the gap
          after it — so they read as the client's, not its siblings. Only the
          left edge moves; amounts stay right. */}
      <div className="pb-3 pl-[calc(9px+0.75rem)]">
        {children.length > 0 ? (
          <ul className="divide-y divide-edge-grid">{children}</ul>
        ) : folded.length > 0 ? null : (
          <p className="pt-1 pb-1 type-support text-subtle">No projects yet.</p>
        )}
        <ArchivedFold count={folded.length}>
          <ul className="divide-y divide-edge-grid">{folded}</ul>
        </ArchivedFold>
        {expenses}
        {inHeading ? null : (
          <div className="-mx-2 mt-1 flex flex-wrap gap-1">{adds}</div>
        )}
      </div>
    </section>
  );
}

function Row({
  project,
  client,
  defaultRate,
  onEdit,
  onRestore,
}: {
  project: Project;
  client: Client | null;
  defaultRate: number | null;
  onEdit: () => void;
  onRestore: () => void;
}) {
  const archived = project.archivedAt != null;
  /* Under an archived client a project bills nothing new either. */
  const recedes = archived || client?.archivedAt != null;
  /* The row is the button, so a client has one Edit (its own) rather
     than one per project; the pencil says it opens where there's no hover
     (.claude/rules/web-ui.md). An archived row's Restore sits beside it,
     since a button cannot hold another. */
  return (
    <li className={archived ? 'flex items-center gap-1' : undefined}>
      <button
        type="button"
        onClick={onEdit}
        className={`${rowButton} ${archived ? '-ml-2 min-w-0 flex-1' : rowBleed} flex items-center gap-3 py-2.5`}
      >
        <span className="sr-only">Edit</span>{' '}
        {/* An archived row recedes: it bills nothing new, so its name steps
            down a shade, its rate goes, and the badge sits with the name. */}
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={`truncate type-control ${recedes ? 'text-muted' : 'text-strong'}`}
          >
            {project.name}
          </span>
          {archived ? (
            <span className="flex-none type-badge text-subtle">Archived</span>
          ) : null}
        </span>
        <span className="flex-none text-right">
          {recedes ? null : (
            <ProjectRate
              project={project}
              client={client}
              userDefaultRate={defaultRate}
            />
          )}
        </span>
        <Pencil
          aria-hidden
          strokeWidth={1.75}
          className="size-3.5 flex-none text-subtle group-hover:text-strong"
        />
      </button>
      {archived ? (
        <RestoreButton name={project.name} onRestore={onRestore} />
      ) : null}
    </li>
  );
}

/** Archived things wait under a count, closed until asked for, so nothing
    looks deleted and nothing takes room it hasn't earned. Open state lives
    here and is not kept: a fold is closed again on the next visit. Always
    mounted, so a restore the server then refuses finds it still open. */
function ArchivedFold({
  count,
  className,
  children,
}: {
  count: number;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`${rowButton} ${rowBleed} flex items-center gap-1.5 py-2 type-label text-muted`}
      >
        <ChevronRight
          aria-hidden
          strokeWidth={2}
          className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
        />
        Archived ({count})
      </button>
      {open ? children : null}
    </div>
  );
}

/** An archived row's Restore: one press, predicted, so the row is back
    among the active at once (Constitution VI). */
function RestoreButton({
  name,
  onRestore,
}: {
  name: string;
  onRestore: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onRestore}
      aria-label={`Restore ${name}`}
      className="flex-none"
    >
      <ArchiveRestore aria-hidden strokeWidth={1.75} />
      <span className="max-sm:hidden">Restore</span>
    </Button>
  );
}

interface Group {
  client: Client | null;
  projects: Project[];
}

/**
 * Active clients in name order, then "No client", then archived clients in
 * name order; within each, active projects A–Z, then archived ones.
 *
 * "No client" is last of the active because it is the residue, not a peer:
 * everything above is a named engagement and this is what did not belong to
 * one. Every client shows, even one with no projects: this is the only list
 * of clients.
 */
function group(projects: Project[], clients: Client[]): Group[] {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const ordered = [...projects].sort(
    (a, b) =>
      Number(a.archivedAt != null) - Number(b.archivedAt != null) ||
      a.name.localeCompare(b.name),
  );
  const named = (archived: boolean): Group[] =>
    clients
      .filter((c) => (c.archivedAt != null) === archived)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((client) => ({
        client,
        projects: ordered.filter((p) => p.clientId === client.id),
      }));

  /* A project whose client is missing (not merely archived) would otherwise
     vanish. Keep it visible under "No client" rather than dropping a row. */
  const orphaned = ordered.filter(
    (p) => p.clientId == null || !byId.has(p.clientId),
  );
  return [
    ...named(false),
    ...(orphaned.length > 0 ? [{ client: null, projects: orphaned }] : []),
    ...named(true),
  ];
}
