'use client';

import { useState } from 'react';
import { useOptimisticMutation, keys } from '@stint/client';
import { firstUnusedColor, formatCurrency, uuidv7 } from '@stint/core';
import { projectColors } from '@stint/design-tokens';
import { Check, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  api,
  ApiError,
  type Client,
  type SubClient,
  type SubClientInput,
} from '@/lib/client/api';
import {
  invalidateSubClients,
  useArchiveSubClient,
  useRestoreSubClient,
} from '@/lib/client/use-archive-sub-client';
import { useMissing, type Missing } from '@/lib/client/use-missing';
import { ArchiveButton } from './archive-button';
import { ColorPicker } from './color-picker';
import { Field } from './field';
import { RateInput, missingRate, parseRate } from './rate-input';

/**
 * Adds or edits a sub-client: who the work is for, under the client who
 * pays. It has a name, a rate and a color and nothing else; billing details
 * are its client's.
 *
 * Archive sits here rather than on the band, as a client's does, and Restore
 * takes its place once archived. Archive, never delete: invoices name it.
 */
export function SubClientDialog({
  open,
  onOpenChange,
  client,
  subClient,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: Client;
  subClient?: SubClient;
}) {
  const archive = useArchiveSubClient();
  const restore = useRestoreSubClient();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {subClient ? 'Edit sub-client' : 'New sub-client'}
          </DialogTitle>
          <DialogDescription>
            {client.name} pays. A sub-client is who the work is for.
          </DialogDescription>
        </DialogHeader>

        {/* Keyed so reopening on another one starts from its values, not the
            last one's. */}
        <SubClientForm
          key={subClient?.id ?? `new-${client.id}`}
          client={client}
          existing={subClient}
          onDone={() => onOpenChange(false)}
          footer={
            subClient && (
              <ArchiveButton
                archived={subClient.archivedAt != null}
                onArchive={() => {
                  archive.mutate(subClient.id);
                  onOpenChange(false);
                }}
                onRestore={() => {
                  restore.mutate(subClient);
                  onOpenChange(false);
                }}
              />
            )
          }
        />
      </DialogContent>
    </Dialog>
  );
}

function SubClientForm({
  client,
  existing,
  onDone,
  footer,
}: {
  client: Client;
  existing?: SubClient;
  onDone: () => void;
  footer?: React.ReactNode;
}) {
  /* The client's color and its other sub-clients': faded in the picker, and
     a new sub-client opens on the first color none of them has. */
  const used = [
    client.color,
    ...client.subClients
      .filter((s) => s.id !== existing?.id)
      .map((s) => s.color),
  ];
  const [name, setName] = useState(existing?.name ?? '');
  const [hourlyRate, setHourlyRate] = useState(
    existing?.hourlyRate != null ? String(existing.hourlyRate) : '',
  );
  const [color, setColor] = useState(() =>
    existing ? existing.color : firstUnusedColor(projectColors, used),
  );
  const check = useMissing(missingIn(name, hourlyRate));

  /* Minted once per form, so a retried add lands on the same row. */
  const [id] = useState(() => existing?.id ?? uuidv7());
  /* Pending: the server validates it, and the form stays to say what it
     refused. */
  const save = useOptimisticMutation({
    queryKey: () => keys.clients(),
    inline: true,
    mutationFn: (body: SubClientInput) =>
      existing
        ? api.updateSubClient(id, body)
        : api.createSubClient(client.id, { id, ...body }),
    invalidate: invalidateSubClients,
    onSuccess: onDone,
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!check.passes()) return;
    save.mutate({
      name: name.trim(),
      hourlyRate: parseRate(hourlyRate),
      color,
    });
  };

  const saveLabel = existing ? 'Save changes' : 'Add sub-client';

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <Field
        label="Name"
        htmlFor="sub-client-name"
        required
        error={check.error('sub-client-name')}
      >
        <Input
          id="sub-client-name"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Acme Corp"
        />
      </Field>

      <Field
        label="Hourly rate"
        htmlFor="sub-client-rate"
        hint={
          client.hourlyRate != null
            ? `Blank bills at ${client.name}'s ${formatCurrency(client.hourlyRate, client.currency ?? undefined)}.`
            : `Blank bills at ${client.name}'s rate.`
        }
        error={check.error('sub-client-rate')}
      >
        <RateInput
          id="sub-client-rate"
          value={hourlyRate}
          onChange={(e) => setHourlyRate(e.target.value)}
          placeholder="150.00"
        />
      </Field>

      <ColorPicker value={color} onChange={setColor} used={used} />

      {save.error ? (
        <p role="alert" className="type-support text-danger">
          {save.error instanceof ApiError
            ? save.error.message
            : 'Couldn’t save this sub-client.'}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-2">
        {footer ? <div className="mr-auto">{footer}</div> : null}
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="accent" disabled={save.isPending}>
          {save.isPending ? (
            <Loader2 aria-hidden className="animate-spin" />
          ) : (
            <Check aria-hidden />
          )}
          {save.isPending ? 'Saving…' : saveLabel}
        </Button>
      </div>
    </form>
  );
}

const missingIn = (name: string, rateText: string): Missing => ({
  'sub-client-name': name.trim() === '' ? 'Name the sub-client.' : undefined,
  'sub-client-rate': missingRate(rateText),
});
