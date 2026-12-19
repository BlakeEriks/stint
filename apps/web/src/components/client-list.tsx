'use client';

import { useMemo, useState } from 'react';
import { useDialog } from '@/lib/client/use-dialog';
import { useQuery } from '@tanstack/react-query';
import { ArchiveRestore, ChevronRight, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  api,
  type Client,
  type Expense,
  type Project,
  type SubClient,
} from '@/lib/client/api';
import { useAllProjects } from '@/lib/client/use-project-colors';
import { Listing, Page, UNDER_TITLE_BAR } from './page';
import { Pip } from './home-shell';
import { ClientDialog } from './client-dialog';
import { SubClientDialog } from './sub-client-dialog';
import { ProjectDialog } from './project-dialog';
import { ClientExpenses } from './client-expenses';
import { ExpenseDialog } from './expense-dialog';
import { keys } from '@stint/client';
import { rowBleed, rowButton } from './row-button';
import { BILLING_PERIOD_LABELS } from '@stint/core';
import { ProjectRate, rateLabel } from './project-rate';
import { useRestoreClient } from '@/lib/client/use-archive-client';
import { useRestoreProject } from '@/lib/client/use-restore-project';
import { useRestoreSubClient } from '@/lib/client/use-archive-sub-client';

/**
 * Every client as a group of its projects and the expenses it owes back,
 * flat on the panel — the one place all three are managed, and the only
 * screen that reaches a project with no client.
 *
 * It is for editing, not reporting: what is owed and how many hours went in
 * belong to a reports screen. Every action is the Edit on the thing it
 * changes, opening a dialog; a project, a sub-client or an expense is added
 * from the end of the client's section. A sub-client is a band under its
 * client's own projects, with its projects hanging from a line beneath it.
 * Each client's heading pins under the
 * frame's title bar as the list scrolls, so the rows in view always say
 * whose they are. Archived clients wait below the active ones in a collapsed
 * section whose count stays visible, so nothing looks deleted, and a client's
 * archived projects fold the same way under its active ones; each archived
 * row restores in one press. `Screens/Clients` shows each state.
 */
export function ClientList() {
  /* Where a new project goes: `clientId` null is no client, and
     `subClientId` null is directly under the client. */
  const [creating, setCreating] = useState<{
    clientId: string | null;
    subClientId: string | null;
  }>();
  const editing = useDialog<Project>();
  const editingClient = useDialog<Client>();
  const addingExpense = useDialog<Client>();
  /* By id, so the dialog reads the client as the list holds it now: its
     colors in use change with every sub-client added. */
  const subClient = useDialog<{ clientId: string; subClientId?: string }>();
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
  const restoreSubClient = useRestoreSubClient();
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
          const row = (
            project: Project,
            client: Client | null,
            under?: SubClient,
          ) => (
            <Row
              key={project.id}
              project={project}
              client={client}
              subClient={under}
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
              onAdd={() =>
                setCreating({
                  clientId: g.client?.id ?? null,
                  subClientId: null,
                })
              }
              onAddSubClient={() =>
                g.client && subClient.show({ clientId: g.client.id })
              }
              onAddExpense={() => g.client && addingExpense.show(g.client)}
              subClients={g.subClients.map(({ subClient: sub, projects }) => {
                const client = g.client as Client;
                // Under an archived client everything is already behind
                // Archived, so a band's projects stay as they are.
                const shown = (p: Project) =>
                  client.archivedAt != null || p.archivedAt == null;
                return (
                  <SubClientGroup
                    key={sub.id}
                    subClient={sub}
                    client={client}
                    defaultRate={defaultRate}
                    onEdit={() =>
                      subClient.show({
                        clientId: client.id,
                        subClientId: sub.id,
                      })
                    }
                    onRestore={() => restoreSubClient.mutate(sub)}
                    onAdd={() =>
                      setCreating({ clientId: client.id, subClientId: sub.id })
                    }
                    folded={projects
                      .filter((p) => !shown(p))
                      .map((p) => row(p, client, sub))}
                  >
                    {projects.filter(shown).map((p) => row(p, client, sub))}
                  </SubClientGroup>
                );
              })}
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
        defaultClientId={creating?.clientId}
        defaultSubClientId={creating?.subClientId}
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
      <SubClientOf
        dialog={subClient}
        clients={clientQuery.data?.clients ?? []}
      />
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

/** A ghost "+ Thing", named for whose it is. */
function Add({
  label,
  name,
  onClick,
}: {
  label: string;
  name: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      aria-label={name}
      className="text-muted"
    >
      <Plus aria-hidden strokeWidth={2.25} />
      {label}
    </Button>
  );
}

/** What a client's section ends with: the ways to add to it. "No client"
    takes only a project. */
function ClientAdds({
  client,
  onAdd,
  onAddSubClient,
  onAddExpense,
}: {
  client: Client | null;
  onAdd: () => void;
  onAddSubClient: () => void;
  onAddExpense: () => void;
}) {
  return (
    <div className="-mx-2 mt-1 flex flex-wrap gap-1">
      <Add
        label="Project"
        name={client ? `Project for ${client.name}` : 'Project with no client'}
        onClick={onAdd}
      />
      {client ? (
        <>
          <Add
            label="Sub-client"
            name={`Sub-client for ${client.name}`}
            onClick={onAddSubClient}
          />
          <Add
            label="Expense"
            name={`Expense for ${client.name}`}
            onClick={onAddExpense}
          />
        </>
      ) : null}
    </div>
  );
}

/**
 * One client and its projects, a region of the panel: a heading, then rows
 * indented to its name, so the belonging is drawn rather than labeled — no
 * "Projects" subheader. The heading pins under the frame's title bar while
 * its rows scroll, and holds the client's Edit. Its own projects come first,
 * then its sub-clients, then its expenses, and the section ends with its
 * adds, at every width.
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
  onAddSubClient,
  onAddExpense,
  subClients,
  expenses,
  folded,
  children,
}: {
  client: Client | null;
  defaultRate: number | null;
  onEditClient: (client: Client) => void;
  onRestoreClient: (client: Client) => void;
  onAdd: () => void;
  onAddSubClient: () => void;
  onAddExpense: () => void;
  /** The client's sub-clients, each a band over its own projects. */
  subClients: React.ReactNode[];
  /** The client's Expenses, below its projects. "No client" has none: an
   *  expense is always some client's to pay back. */
  expenses: React.ReactNode;
  /** The client's archived projects, folded under its active ones so a long
   *  history never pushes the next client down. */
  folded: React.ReactNode[];
  children: React.ReactNode[];
}) {
  const archived = client?.archivedAt != null;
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
        ) : folded.length > 0 || subClients.length > 0 ? null : (
          <p className="pt-1 pb-1 type-support text-subtle">No projects yet.</p>
        )}
        <ArchivedFold count={folded.length}>
          <ul className="divide-y divide-edge-grid">{folded}</ul>
        </ArchivedFold>
        {subClients}
        {expenses}
        {/* An archived client bills nothing new, so nothing is added to it
            until it is restored. */}
        {archived ? null : (
          <ClientAdds
            client={client}
            onAdd={onAdd}
            onAddSubClient={onAddSubClient}
            onAddExpense={onAddExpense}
          />
        )}
      </div>
    </section>
  );
}

/**
 * One sub-client: a band that is its Edit, tinted so it reads as a small
 * heading among the client's rows, then its projects hanging from a guide
 * line and ending with their own add. Not a `<section>`: it is part of its
 * client's.
 *
 * Archived, it is the band alone with Restore, since it and its projects
 * take no new time until it is back.
 */
function SubClientGroup({
  subClient,
  client,
  defaultRate,
  onEdit,
  onRestore,
  onAdd,
  folded,
  children,
}: {
  subClient: SubClient;
  client: Client;
  defaultRate: number | null;
  onEdit: () => void;
  onRestore: () => void;
  onAdd: () => void;
  folded: React.ReactNode[];
  children: React.ReactNode[];
}) {
  const archived = subClient.archivedAt != null;
  /* Under an archived client a sub-client bills nothing new either. */
  const live = !archived && client.archivedAt == null;
  return (
    <div className="mt-2 mb-1">
      {/* The band bleeds as a row's highlight does (`rowBleed`), and its
          Restore sits beside the button, since a button cannot hold
          another. */}
      <div className="-mx-2 flex items-center gap-1 rounded-lg border border-edge-subtle bg-surface-elevated px-1 transition-colors hover:border-edge-default hover:bg-surface-hover">
        <button
          type="button"
          onClick={onEdit}
          className={`${rowButton} flex min-w-0 flex-1 items-center gap-2.5 py-[7px]`}
        >
          <Pip color={subClient.color ?? client.color} />
          <span className="sr-only">Edit</span>{' '}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span
                className={`truncate type-control ${live ? 'text-strong' : 'text-muted'}`}
              >
                {subClient.name}
              </span>
              {archived ? (
                <span className="flex-none type-badge text-subtle">
                  Archived
                </span>
              ) : null}
            </span>
            {live ? (
              <span className="block truncate type-support text-subtle">
                {subClientRate(subClient, client, defaultRate)}
              </span>
            ) : null}
          </span>
          {archived ? null : (
            <Pencil
              aria-hidden
              strokeWidth={1.75}
              className="size-3.5 flex-none text-subtle group-hover:text-strong"
            />
          )}
        </button>
        {archived ? (
          <RestoreButton name={subClient.name} onRestore={onRestore} />
        ) : null}
      </div>
      {archived ? null : (
        <div className="mt-0.5 ml-2 border-l border-edge-default pl-[18px]">
          {children.length > 0 ? (
            <ul className="divide-y divide-edge-grid">{children}</ul>
          ) : folded.length > 0 ? null : (
            <p className="py-2 type-support text-subtle">No projects yet.</p>
          )}
          <ArchivedFold count={folded.length}>
            <ul className="divide-y divide-edge-grid">{folded}</ul>
          </ArchivedFold>
          {live ? (
            <div className="-mx-2 mt-1 flex">
              <Add
                label="Project"
                name={`Project for ${subClient.name}`}
                onClick={onAdd}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** A sub-client's own rate, or the one it falls back to and whose it is. */
function subClientRate(
  subClient: SubClient,
  client: Client,
  defaultRate: number | null,
) {
  if (subClient.hourlyRate != null)
    return rateLabel(subClient.hourlyRate, client);
  if (client.hourlyRate != null)
    return `${rateLabel(client.hourlyRate, client)} · from client`;
  return clientRate(client, defaultRate);
}

/** The sub-client dialog, on the client as the list holds it now. */
function SubClientOf({
  dialog,
  clients,
}: {
  dialog: ReturnType<
    typeof useDialog<{ clientId: string; subClientId?: string }>
  >;
  clients: Client[];
}) {
  const client = clients.find((c) => c.id === dialog.subject?.clientId);
  if (!client) return null;
  return (
    <SubClientDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      client={client}
      subClient={client.subClients.find(
        (s) => s.id === dialog.subject?.subClientId,
      )}
    />
  );
}

function Row({
  project,
  client,
  subClient,
  defaultRate,
  onEdit,
  onRestore,
}: {
  project: Project;
  client: Client | null;
  subClient?: SubClient;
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
              subClient={subClient}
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
  /** The projects directly under the client. */
  projects: Project[];
  subClients: { subClient: SubClient; projects: Project[] }[];
}

/**
 * Active clients in name order, then "No client", then archived clients in
 * name order; within each, active projects A–Z, then archived ones, and its
 * sub-clients the same way, each with its own projects.
 *
 * "No client" is last of the active because it is the residue, not a peer:
 * everything above is a named engagement and this is what did not belong to
 * one. Every client shows, even one with no projects: this is the only list
 * of clients.
 */
function group(projects: Project[], clients: Client[]): Group[] {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const archivedLast = (
    a: { name: string; archivedAt: string | null },
    b: { name: string; archivedAt: string | null },
  ) =>
    Number(a.archivedAt != null) - Number(b.archivedAt != null) ||
    a.name.localeCompare(b.name);
  const ordered = [...projects].sort(archivedLast);
  const named = (archived: boolean): Group[] =>
    clients
      .filter((c) => (c.archivedAt != null) === archived)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((client) => {
        const own = ordered.filter((p) => p.clientId === client.id);
        const subClients = [...client.subClients].sort(archivedLast);
        const known = new Set(subClients.map((s) => s.id));
        return {
          client,
          /* A project whose sub-client is missing stays visible under its
             client rather than dropping a row. */
          projects: own.filter(
            (p) => p.subClientId == null || !known.has(p.subClientId),
          ),
          subClients: subClients.map((subClient) => ({
            subClient,
            projects: own.filter((p) => p.subClientId === subClient.id),
          })),
        };
      });

  /* A project whose client is missing (not merely archived) would otherwise
     vanish. Keep it visible under "No client" rather than dropping a row. */
  const orphaned = ordered.filter(
    (p) => p.clientId == null || !byId.has(p.clientId),
  );
  return [
    ...named(false),
    ...(orphaned.length > 0
      ? [{ client: null, projects: orphaned, subClients: [] }]
      : []),
    ...named(true),
  ];
}
