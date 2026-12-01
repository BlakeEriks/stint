'use client';

import { useEffect } from 'react';
import { useLeaveGuard } from '@/lib/client/use-leave-guard';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { keys } from '@stint/client';
import { Button } from '@/components/ui/button';
import { Field, TriggerChevron, triggerClass } from './field';
import { ClientPicker } from './client-picker';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Loader2 } from 'lucide-react';
import { formatCurrency, type Period } from '@stint/core';
import {
  api,
  type Client,
  type GroupingMode,
  type InvoicePreview,
  type Settings,
} from '@/lib/client/api';
import { DetailPage, FILL, Listing } from './page';
import { DIM } from './invoice-preview-card';
import { PeriodPicker } from './invoice-period';
import { TemplateControl } from './template-dialog';
import { ConfirmDialog } from './confirm-dialog';
import {
  type Draft,
  draftOf,
  type Edited,
  linkedDraft,
  useInvoiceDraft,
} from './invoice-draft';
import { Notices } from './invoice-notices';
import { InvoiceSheetEdits } from './invoice-sheet-edits';

const GROUPINGS: { value: GroupingMode; label: string; hint: string }[] = [
  {
    value: 'summary',
    label: 'One summary line',
    hint: 'One line per rate, with your own text.',
  },
  { value: 'entry', label: 'Every entry', hint: 'One line per time entry.' },
  {
    value: 'task',
    label: 'By task',
    hint: 'Entries with the same name and rate are summed.',
  },
  { value: 'project', label: 'By project', hint: 'One line per project.' },
  { value: 'day', label: 'By day', hint: 'One line per day worked.' },
];
/**
 * The invoice, edited where it prints.
 *
 * The card answers every change: what the form knows at once, what the
 * server computes (the lines) once typing settles. Saving allocates a
 * gapless number and creates the draft, so it waits until the card is the
 * server's current answer.
 */
export function NewInvoice() {
  /* Keyed by the link: the Inbox stays reachable here, so a row pressed on
     this page changes the address and must open its own draft. */
  const params = useSearchParams();
  /* The form paints once, its client list, terms and payment profiles in
     place; what a chosen client then loads fills in as it is asked for. The
     back link is the frame, so it stands while they load. */
  const clients = useQuery({
    queryKey: keys.clients(),
    queryFn: () => api.clients(),
  });
  const settings = useQuery({
    queryKey: keys.settings(),
    queryFn: () => api.settings(),
  });
  const profiles = useQuery({
    queryKey: keys.paymentProfiles(),
    queryFn: () => api.paymentProfiles(),
  });
  return (
    <DetailPage back="/invoices" label="Invoices" workspace letter fills>
      <Listing query={[clients, settings, profiles]}>
        {([c]) => (
          <Form
            key={params.toString()}
            initial={linkedDraft(params, c.clients)}
          />
        )}
      </Listing>
    </DetailPage>
  );
}

/** New invoice, opened on a draft: every field but the client, which it
 *  keeps. Saving keeps its number. */
export function EditInvoice({ id }: { id: string }) {
  const invoice = useQuery({
    queryKey: keys.invoice(id),
    queryFn: () => api.invoice(id),
  });
  const clients = useQuery({
    queryKey: keys.clients(),
    queryFn: () => api.clients(),
  });
  const settings = useQuery({
    queryKey: keys.settings(),
    queryFn: () => api.settings(),
  });
  const profiles = useQuery({
    queryKey: keys.paymentProfiles(),
    queryFn: () => api.paymentProfiles(),
  });
  return (
    <DetailPage back={`/invoices/${id}`} label="Invoice" workspace letter fills>
      <Listing
        query={[invoice, clients, settings, profiles]}
        missing="That invoice no longer exists."
      >
        {([inv, , , p]) =>
          inv.status === 'draft' ? (
            <Form editing={inv} initial={draftOf(inv, p.paymentProfiles)} />
          ) : (
            <p className="type-body text-muted">
              {inv.invoiceNumber} is {inv.status}, and only a draft can be
              edited.
            </p>
          )
        }
      </Listing>
    </DetailPage>
  );
}

/** The page's layout: what the invoice is lives in `useInvoiceDraft`, and
    the sheet's own edits in `InvoiceSheetEdits`. */
function Form({ editing, initial }: { editing?: Edited; initial?: Draft }) {
  const invoice = useInvoiceDraft(editing, initial);
  const { draft, period, carried, save } = invoice;
  const guard = useLeaveGuard(invoice.changed);

  return (
    <>
      <LeaveDialog
        leaving={guard.leaving}
        onStay={guard.stay}
        editing={editing}
        blocked={invoice.blocked}
        canSave={invoice.canSave}
        press={save}
      />
      <div className={`@container/new flex flex-col gap-5 ${FILL}`}>
        <TitleBar
          editing={editing}
          preview={invoice.preview}
          updating={invoice.updating}
          canSave={invoice.canSave}
          press={save}
        />

        <Controls
          editing={editing !== undefined}
          clients={invoice.clients}
          draft={draft}
          setDraft={invoice.setDraft}
          shown={{
            today: invoice.issued,
            lastPending: carried.lastPending,
            groupingMode: carried.groupingMode,
            settings: invoice.settings,
          }}
          period={period}
        />

        <Notices
          settings={invoice.settings}
          client={invoice.client}
          clientId={draft.clientId}
          period={period}
          onStartFrom={invoice.startFrom}
          noSummaryText={invoice.noSummaryText}
          lastPending={carried.lastPending}
          earlyDue={invoice.earlyDue}
          preview={invoice.preview}
          error={invoice.error}
        />

        <InvoiceSheetEdits invoice={invoice} />
      </div>
    </>
  );
}

/** What decides the lines, and how the page looks, so it leads; the rest is
    on the page. Client comes first, so it has focus on a new invoice. */
function Controls({
  editing,
  clients,
  draft,
  setDraft,
  shown,
  period,
}: {
  editing: boolean;
  clients: Client[];
  draft: Draft;
  setDraft: React.Dispatch<React.SetStateAction<Draft>>;
  shown: {
    today: string;
    lastPending: boolean;
    groupingMode: GroupingMode;
    settings: Settings | undefined;
  };
  period: Period;
}) {
  return (
    // Period is widest, so it reads in full: "Oct 1 – Oct 31, 2026".
    <div className="grid gap-4 @min-[560px]/new:grid-cols-2 @min-[760px]/new:grid-cols-[1fr_1.4fr_1fr_1fr]">
      <Field label="Client" htmlFor="inv-client" required>
        {/* A draft keeps its client: another is a new invoice. */}
        <ClientPicker
          id="inv-client"
          disabled={editing}
          clients={clients}
          value={draft.clientId || null}
          autoFocus={!editing && draft.clientId === ''}
          // Another client brings its own payment details.
          onChange={(id) =>
            setDraft((d) => ({
              ...d,
              clientId: id ?? '',
              paymentProfileId: '',
            }))
          }
          placeholder="Choose a client…"
        />
      </Field>
      <Field label="Period" htmlFor="inv-period">
        <PeriodPicker
          id="inv-period"
          today={shown.today}
          value={period}
          onChange={(p) => setDraft((d) => ({ ...d, ...p }))}
        />
      </Field>
      {/* Shown once the client's last invoice says its format, so a carried
          grouping never flips in after a default. */}
      {!shown.lastPending ? (
        <Field label="Show time as" htmlFor="inv-group">
          <GroupingPicker
            value={shown.groupingMode}
            onChange={(mode) => setDraft((d) => ({ ...d, groupingMode: mode }))}
          />
        </Field>
      ) : null}
      {shown.settings ? (
        <Field label="Template" htmlFor="inv-template">
          <TemplateControl
            id="inv-template"
            template={shown.settings.invoiceTemplate}
          />
        </Field>
      ) : null}
    </div>
  );
}

const PHONE_BAR =
  '@max-[560px]/new:sticky @max-[560px]/new:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] @max-[560px]/new:z-10 @max-[560px]/new:order-last @max-[560px]/new:justify-between @max-[560px]/new:rounded-lg @max-[560px]/new:border @max-[560px]/new:border-edge-subtle @max-[560px]/new:bg-surface-primary @max-[560px]/new:px-3 @max-[560px]/new:py-2.5';

/** One label for a new draft and an edit: both save a draft, which Mark
    sent issues. */
const pressLabel = (pending: boolean) => (pending ? 'Saving…' : 'Save draft');

/** The heading, and what's due beside Save draft. */
function TitleBar({
  editing,
  preview,
  updating,
  canSave,
  press,
}: {
  editing: Edited | undefined;
  preview: InvoicePreview | undefined;
  updating: boolean;
  canSave: boolean;
  press: { mutate: () => void; isPending: boolean };
}) {
  return (
    /* On a phone the title row gives way (`contents`), and what it held is
       a bar pinned to the bottom, over the timer bar: its 52px and the
       0.75rem it floats by. */
    <div className="flex items-center justify-between gap-4 @max-[560px]/new:contents">
      <h1 className="type-title whitespace-nowrap text-strong">
        {editing ? `Edit ${editing.invoiceNumber}` : 'New invoice'}
      </h1>
      <div className={`flex items-center gap-4 ${PHONE_BAR}`}>
        <Due preview={preview} updating={updating} />
        <Button
          type="button"
          variant="accent"
          onClick={() => press.mutate()}
          disabled={!canSave}
        >
          {press.isPending ? (
            <Loader2 aria-hidden className="animate-spin" />
          ) : null}
          {pressLabel(press.isPending)}
        </Button>
      </div>
    </div>
  );
}

/** What Save draft would bill, beside it: the entries and the amount due,
    or Updating while the server recomputes them. */
function Due({
  preview,
  updating,
}: {
  preview: InvoicePreview | undefined;
  updating: boolean;
}) {
  if (!preview && !updating) return null;
  return (
    // In the phone bar the count stands under the amount, so neither wraps.
    <span className="flex items-baseline gap-3 @max-[560px]/new:flex-col @max-[560px]/new:items-start @max-[560px]/new:gap-0">
      <span className="whitespace-nowrap type-support text-subtle">
        {updating ? 'Updating…' : preview ? billedCount(preview) : null}
      </span>
      {preview ? (
        <span
          className={`type-amount text-strong transition-opacity duration-150 ${updating ? DIM : ''}`}
        >
          {formatCurrency(preview.total, preview.currency)}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Leaving the form with changes asks first. Nothing is saved unasked:
 * a draft takes a number and holds its period's work, so the user decides
 * whether one exists. Save draft is the form's own press, which opens the
 * draft; Discard goes where the link pointed. Editing a draft, it reads
 * Discard changes: the draft stays, and a bare Discard reads as deleting it.
 */
function LeaveDialog({
  leaving,
  onStay,
  editing,
  blocked,
  canSave,
  press,
}: {
  leaving: string | null;
  onStay: () => void;
  editing: Edited | undefined;
  blocked: string | null;
  canSave: boolean;
  press: {
    mutate: (to: string) => void;
    reset: () => void;
    isPending: boolean;
    error: unknown;
  };
}) {
  const router = useRouter();
  const { reset } = press;
  // A refusal from an earlier press must not read as this one's.
  useEffect(() => {
    if (leaving !== null) reset();
  }, [leaving, reset]);
  const loses = editing
    ? 'Leaving loses your changes.'
    : 'Leaving loses this invoice. A draft keeps it to finish later: it takes the next number and holds this work until you send or delete it.';
  return (
    <ConfirmDialog
      open={leaving !== null}
      onOpenChange={(open) => {
        if (!open) onStay();
      }}
      title={
        editing
          ? `Save changes to ${editing.invoiceNumber}?`
          : 'Save this invoice as a draft?'
      }
      description={
        blocked ? `${loses} It can't be saved yet: ${blocked}` : loses
      }
      confirmLabel="Save draft"
      pendingLabel="Saving…"
      keepLabel="Keep editing"
      pending={press.isPending}
      disabled={!canSave}
      error={press.error}
      secondary={{
        label: editing ? 'Discard changes' : 'Discard',
        onPress: () => {
          if (leaving !== null) router.push(leaving);
        },
      }}
      onConfirm={() => {
        if (leaving !== null) press.mutate(leaving);
      }}
    />
  );
}

/** What the figure is made of: its entries, and its expenses when there
    are any, so a total with no time doesn't read as a mistake. */
function billedCount(preview: InvoicePreview) {
  const entries = preview.entryCount;
  const expenses = preview.lineItems.filter((l) => l.unit === 'expense').length;
  const parts = [];
  if (entries > 0 || expenses === 0)
    parts.push(`${entries} entr${entries === 1 ? 'y' : 'ies'}`);
  if (expenses > 0)
    parts.push(`${expenses} expense${expenses === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

/**
 * How the lines are rolled up.
 *
 * A menu rather than a `Select`: each mode is a label over its consequence,
 * and the consequence is what the user is choosing between. A native option
 * is one line of text, which has no room for it.
 */
function GroupingPicker({
  value,
  onChange,
}: {
  value: GroupingMode;
  onChange: (mode: GroupingMode) => void;
}) {
  const selected = GROUPINGS.find((g) => g.value === value);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger id="inv-group" className={triggerClass}>
        <span className="truncate">{selected?.label}</span>
        <TriggerChevron />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(v) => onChange(v as GroupingMode)}
        >
          {GROUPINGS.map((g) => (
            <DropdownMenuRadioItem
              key={g.value}
              value={g.value}
              /* `items-start` and a taller row: the check sits with the label
                 line, not centered against two lines of text. */
              className="items-start pl-8"
            >
              <span className="flex flex-col gap-0.5">
                <span>{g.label}</span>
                <span className="type-support text-subtle">{g.hint}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
