'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  invalidateEntryData,
  keys,
  useOptimisticMutation,
} from '@stint/client';
import { formatCompact } from '@stint/core';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  api,
  ApiError,
  type BilledElsewhere,
  type Client,
} from '@/lib/client/api';
import { ConfirmDialog } from './confirm-dialog';
import { Field } from './field';
import { shortDate } from './invoice-bits';

/**
 * How far a client's work was billed before Stint: one date that marks the
 * client's unbilled entries on or before it billed elsewhere, and unmarks
 * those after, so a mistake is undone by an earlier date or a cleared one.
 *
 * It opens on the day the last marked entry starts on, an import's cutoff
 * included, since the marks are the only record. Every press is counted by
 * the server first and confirmed with the figures (Constitution I); an entry
 * tracked later before the date stays unbilled until the date is set again.
 */
export function BilledElsewhereField({ client }: { client: Client }) {
  const current = useQuery({
    queryKey: keys.billedElsewhere(client.id),
    queryFn: () => api.billedElsewhere(client.id, null),
  });
  /* Undefined until typed in, so it shows the server's date once it loads. */
  const [typed, setTyped] = useState<string>();
  const through = (typed ?? current.data?.through ?? '') || null;
  /* The date a press asked about: its counts load, then the confirm opens. */
  const [asked, setAsked] = useState<{ through: string | null } | null>(null);
  const counts = useQuery({
    queryKey: keys.billedElsewhere(client.id, asked ?? { through: null }),
    queryFn: () => api.billedElsewhere(client.id, asked?.through ?? null),
    enabled: asked !== null,
    staleTime: 0,
    gcTime: 0,
  });
  const save = useSaveBilledElsewhere(client.id, () => {
    setAsked(null);
    setTyped(undefined);
  });
  const counting = asked !== null && counts.isFetching;
  const label = through ? 'Mark entries billed' : 'Unmark entries';

  return (
    <section className="flex flex-col gap-3 border-t border-edge-subtle pt-5">
      <div className="flex flex-wrap items-end gap-2">
        <Field
          label="Billed elsewhere through"
          htmlFor="client-billed-through"
          hint="Its entries on or before this date were billed outside Stint."
          className="flex-1 basis-40"
        >
          <Input
            id="client-billed-through"
            type="date"
            value={through ?? ''}
            onChange={(e) => setTyped(e.target.value)}
          />
        </Field>
        <Button
          type="button"
          disabled={counting || current.isLoading}
          onClick={() => {
            save.reset();
            /* The same date after a failed count is the same key: ask again. */
            if (asked?.through === through) void counts.refetch();
            else setAsked({ through });
          }}
        >
          {counting ? <Loader2 aria-hidden className="animate-spin" /> : null}
          {counting ? 'Counting…' : label}
        </Button>
      </div>
      {counts.error ? (
        <p role="alert" className="type-support text-danger">
          {counts.error instanceof ApiError
            ? counts.error.message
            : 'Couldn’t count this client’s entries.'}
        </p>
      ) : null}
      {asked && counts.data && !counts.isFetching ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setAsked(null)}
          title={
            asked.through
              ? `Billed elsewhere through ${shortDate(asked.through)}?`
              : 'Unmark every entry billed elsewhere?'
          }
          description={describe(counts.data, asked.through)}
          confirmLabel="Update entries"
          pendingLabel="Updating…"
          disabled={!counts.data.marks.entries && !counts.data.unmarks.entries}
          pending={save.isPending}
          error={save.error}
          onConfirm={() => save.mutate(asked.through)}
        />
      ) : null}
    </section>
  );
}

const entries = ({ entries, seconds }: BilledElsewhere['marks']) =>
  `${entries} ${entries === 1 ? 'entry' : 'entries'} (${formatCompact(seconds)})`;

/** What the press changes, with its figures (`docs/voice.md`). */
function describe(change: BilledElsewhere, through: string | null) {
  const { marks, unmarks } = change;
  if (!marks.entries && !unmarks.entries) return 'No unbilled entries change.';
  const date = shortDate(through);
  return [
    marks.entries
      ? `${entries(marks)} on or before ${date} leave unbilled and won’t go on an invoice.`
      : null,
    unmarks.entries
      ? `${entries(unmarks)}${through ? ` after ${date}` : ''} go back to unbilled.`
      : null,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Pending: the server decides which entries change, and the confirm stays
 * open to say what it refused. A mark moves Unbilled, the calendar and any
 * draft that held a marked entry, so those refetch. The answer is the
 * client's date read after the write, cached before the typed date lets go
 * so the field never shows the old one meanwhile.
 */
function useSaveBilledElsewhere(clientId: string, onSaved: () => void) {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    queryKey: () => keys.billedElsewhere(clientId),
    inline: true,
    mutationFn: (through: string | null) =>
      api.setBilledElsewhere(clientId, through),
    invalidate: (qc) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: keys.invoices() }),
        qc.invalidateQueries({ queryKey: keys.invoicePreview() }),
        invalidateEntryData(qc),
      ]),
    onSuccess: (answer) => {
      queryClient.setQueryData(keys.billedElsewhere(clientId), answer);
      onSaved();
    },
  });
}
