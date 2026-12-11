'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  useOptimisticMutation,
  keys,
  predictArchive,
  predictSave,
} from '@stint/client';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Check, Plus } from 'lucide-react';
import { uuidv7 } from '@stint/core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, type Project } from '@/lib/client/api';
import { ArchiveButton } from './archive-button';
import { ClientForm } from './client-form';
import { ClientPicker } from './client-picker';
import {
  invalidateProjects,
  useRestoreProject,
} from '@/lib/client/use-restore-project';
import { RateInput, missingRate, parseRate } from './rate-input';
import { Field } from './field';
import { useMissing, type Missing } from '@/lib/client/use-missing';

/**
 * A dialog rather than a page: a project is four fields, and it is created
 * mid-flow — from the picker while starting a timer — so leaving the screen
 * would lose what the user was doing.
 *
 * It can also create the client, so a new account can attach its first
 * project to something without leaving for `/clients`.
 *
 * The client form REPLACES this dialog's content rather than opening a second
 * dialog on top of it: stacked dialogs mean two overlays and two focus traps
 * competing. The project fields live in component state, so they survive the
 * detour and are still there on return.
 */
export function ProjectDialog({
  open,
  onOpenChange,
  existing,
  defaultClientId,
  defaultSubClientId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing?: Project;
  defaultClientId?: string | null;
  /** One of `defaultClientId`'s sub-clients, for a project added under it. */
  defaultSubClientId?: string | null;
  onSaved?: (project: Project) => void;
}) {
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState<string | null>(null);
  const [subClientId, setSubClientId] = useState<string | null>(null);
  const [hourlyRate, setHourlyRate] = useState('');
  const [billable, setBillable] = useState(true);
  const [addingClient, setAddingClient] = useState(false);
  const check = useMissing(missingIn(name, hourlyRate));

  // Reset each time it opens, so a canceled edit does not leak into the
  // next one.
  useEffect(() => {
    if (!open) return;
    setName(existing?.name ?? '');
    setClientId(existing?.clientId ?? defaultClientId ?? null);
    setSubClientId(
      existing ? existing.subClientId : (defaultSubClientId ?? null),
    );
    setHourlyRate(
      existing?.hourlyRate != null ? String(existing.hourlyRate) : '',
    );
    setBillable(existing?.isBillableDefault ?? true);
    // Reopening must never land on the client form — it is a detour, not a
    // state the dialog can be left in.
    setAddingClient(false);
    check.reset();
  }, [open, existing, defaultClientId, defaultSubClientId, check.reset]);

  const { data: clientData } = useQuery({
    queryKey: keys.clients(),
    queryFn: () => api.clients(),
    enabled: open,
  });
  const clients = clientData?.clients ?? [];

  /* Predicted: the dialog closes and the row shows on the press, in every
     project list it belongs in. The id is minted here (`uuidv7`), so the
     row is the real one and a caller such as the picker can select it at
     once. A refusal takes it back and the notice says why. */
  const save = useOptimisticMutation<Project, Project, unknown>({
    queryKey: () => keys.projects(),
    mutationFn: ({ id, archivedAt: _, ...body }) =>
      existing
        ? api.updateProject(id, body)
        : api.createProject({ id, ...body }),
    predict: (current, project, key) => predictSave(project, current, key),
    invalidate: invalidateProjects,
  });

  /* Archive lives here rather than on the row: it's rare. Predicted: the dialog closes and the row goes
     on the press; a refusal puts it back and the notice says why. Archive,
     never delete: entries and invoices reference the project. */
  const archive = useOptimisticMutation<string, unknown, unknown>({
    queryKey: () => keys.projects(),
    mutationFn: (id) => api.archiveProject(id),
    predict: (current, id, key) => predictArchive('projects', id, current, key),
    invalidate: invalidateProjects,
  });
  const restore = useRestoreProject(clientData?.clients);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!check.passes()) return;
    const project: Project = {
      id: existing?.id ?? uuidv7(),
      name: name.trim(),
      clientId,
      subClientId,
      hourlyRate: parseRate(hourlyRate),
      isBillableDefault: billable,
      archivedAt: existing?.archivedAt ?? null,
    };
    save.mutate(project);
    onSaved?.(project);
    onOpenChange(false);
  };

  if (addingClient) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New client</DialogTitle>
            <DialogDescription>
              Saving it selects it for this project.
            </DialogDescription>
          </DialogHeader>

          {/* The same form `ClientDialog` uses, so the field set and
              validation cannot drift. Saving selects the new client and comes straight
              back to the project; canceling abandons only the client. */}
          <ClientForm
            onSaved={(client) => {
              setClientId(client.id);
              setSubClientId(null);
              setAddingClient(false);
            }}
            onCancel={() => setAddingClient(false)}
          />
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{existing ? 'Edit project' : 'New project'}</DialogTitle>
          <DialogDescription>
            Projects group time entries and set the rate they bill at.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Field
            label="Name"
            htmlFor="project-name"
            error={check.error('project-name')}
          >
            <Input
              id="project-name"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Website redesign"
            />
          </Field>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="project-client" className={LABEL}>
              Client
            </Label>
            <ClientPicker
              id="project-client"
              clients={clients}
              value={clientId}
              subClientId={subClientId}
              /* The one field places the project: a sub-client is always
                 one of the chosen client's, so the two never disagree. */
              onChange={(client, subClient) => {
                setClientId(client);
                setSubClientId(subClient);
              }}
              onAdd={() => setAddingClient(true)}
            />
          </div>

          <Field
            label="Hourly rate"
            htmlFor="project-rate"
            hint={`Defaults to the ${subClientId ? 'sub-client' : 'client'}'s rate.`}
            error={check.error('project-rate')}
          >
            <RateInput
              id="project-rate"
              value={hourlyRate}
              onChange={(e) => setHourlyRate(e.target.value)}
              placeholder="150.00"
            />
          </Field>

          <label className="flex items-center gap-2.5 type-control text-primary">
            <input
              type="checkbox"
              checked={billable}
              onChange={(e) => setBillable(e.target.checked)}
              /* Neutral, not the accent: the dialog's one accent is its
                 submit button, and a checked box is state, not the primary
                 action. */
              className="size-4 accent-[var(--text-muted)]"
            />
            Billable by default
          </label>

          <DialogFooter>
            {/* At the far end from Save, so it is never hit by habit. */}
            {existing ? (
              <ArchiveButton
                archived={existing.archivedAt != null}
                className="mr-auto"
                onArchive={() => {
                  archive.mutate(existing.id);
                  onOpenChange(false);
                }}
                onRestore={() => {
                  restore.mutate(existing);
                  onOpenChange(false);
                }}
              />
            ) : null}
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            {/* Icon plus label, like every other action in the app. The
                glyph is `aria-hidden`, so the accessible name is the label
                alone. */}
            <Button type="submit" variant="accent">
              {existing ? <Check aria-hidden /> : <Plus aria-hidden />}
              {existing ? 'Save changes' : 'Add project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const LABEL = 'type-label text-subtle';

const missingIn = (name: string, rateText: string): Missing => ({
  'project-name': name.trim() === '' ? 'Name the project.' : undefined,
  'project-rate': missingRate(rateText),
});
