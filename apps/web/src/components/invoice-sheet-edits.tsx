import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { keys } from '@stint/client';
import { offeredSchedules } from '@stint/core';
import { Plus } from 'lucide-react';
import { useDialog } from '@/lib/client/use-dialog';
import type { Client, Expense, PaymentProfile } from '@/lib/client/api';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ClientDialog } from './client-dialog';
import { ExpenseDialog } from './expense-dialog';
import { type Charge, ChargeDialog } from './charge-dialog';
import { PaymentProfileDialog } from './payment-profile-dialog';
import { BusinessDialog } from './business-dialog';
import { InvoiceDatesDialog } from './invoice-dates-dialog';
import { summarize } from './payment-profiles';
import {
  businessOf,
  type CardEdits,
  InvoicePreviewCard,
} from './invoice-preview-card';
import type { DraftCharge, InvoiceDraft } from './invoice-draft';

/**
 * The sheet, edited where it prints: the card, and the dialogs its presses
 * open. Which dialog is open is the sheet's own, not the form's.
 */
export function InvoiceSheetEdits({ invoice }: { invoice: InvoiceDraft }) {
  const { editing, draft, client, settings, carried } = invoice;
  /* `undefined` adds an expense; an expense, edits it. */
  const expenseDialog = useDialog<Expense | undefined>();
  /* `'new'` adds a charge; a key, edits that one. */
  const chargeDialog = useDialog<string>();
  const [newProfileOpen, setNewProfileOpen] = useState(false);
  const [editingClient, setEditingClient] = useState(false);
  const [editingSender, setEditingSender] = useState(false);
  const [editingDates, setEditingDates] = useState(false);

  return (
    <>
      {/* The page is there before a client is: what doesn't depend on
          one prints, and Billed to says what is still to choose. */}
      <InvoicePreviewCard
        noSender={invoice.noSender}
        preview={invoice.preview}
        client={client}
        // A draft prints the sender frozen on it, as sending keeps it.
        business={editing?.business ?? businessOf(settings)}
        number={invoice.number}
        issued={invoice.issued}
        due={invoice.due}
        reference={carried.reference.trim()}
        notes={draft.notes.trim()}
        payment={invoice.payment}
        schedules={carried.schedules}
        updating={invoice.updating}
        edit={cardEdits({
          invoice,
          open: {
            sender: () => setEditingSender(true),
            dates: () => setEditingDates(true),
            client: () => setEditingClient(true),
            newProfile: () => setNewProfileOpen(true),
          },
          chargeDialog,
          expenseDialog,
        })}
      />

      {editingSender && settings ? (
        <BusinessDialog onOpenChange={setEditingSender} settings={settings} />
      ) : null}
      {editingDates ? (
        <InvoiceDatesDialog
          onOpenChange={setEditingDates}
          settings={editing ? undefined : settings}
          number={invoice.number}
          issued={invoice.issued}
          due={invoice.due}
          onDue={invoice.setDue}
        />
      ) : null}
      <ClientDialogs
        client={client}
        editing={editingClient}
        onEditingChange={setEditingClient}
        expenseDialog={expenseDialog}
      />
      <ChargeEditor
        dialog={chargeDialog}
        charges={draft.charges}
        onChange={(charges) => invoice.set('charges', charges)}
        currency={invoice.currency}
      />
      <PaymentProfileDialog
        open={newProfileOpen}
        onOpenChange={setNewProfileOpen}
        onSaved={invoice.addProfile}
      />
    </>
  );
}

/** A press on the page for something set above it goes to that control:
    Billed to and Add an expense to Client, the page's Period to the form's. */
const focusControl = (id: string) => () => document.getElementById(id)?.focus();
const focusClient = focusControl('inv-client');
const focusPeriod = focusControl('inv-period');

/** What the page edits, each where it prints. */
function cardEdits({
  invoice,
  open,
  chargeDialog,
  expenseDialog,
}: {
  invoice: InvoiceDraft;
  open: {
    sender: () => void;
    dates: () => void;
    client: () => void;
    newProfile: () => void;
  };
  chargeDialog: { show: (key: string) => void };
  expenseDialog: { show: (expense: Expense | undefined) => void };
}): CardEdits {
  const { draft, set, carried } = invoice;
  const { summary } = carried;
  const hasClient = invoice.client !== undefined;
  const toggleExpense = (id: string, bill: boolean) =>
    set(
      'excludedExpenseIds',
      bill
        ? draft.excludedExpenseIds.filter((x) => x !== id)
        : [...draft.excludedExpenseIds, id],
    );
  // An expense is the client's: before one is chosen, Add an expense goes
  // to where one is, as Billed to does.
  const addExpense = hasClient ? expenseDialog : { show: focusClient };
  // The tables page 2 offers, once the grouping is known.
  const offered = carried.lastPending
    ? undefined
    : offeredSchedules(carried.groupingMode);
  return {
    // A draft froze its sender when it was made, so Settings no longer
    // reaches it.
    onBusiness: invoice.editing ? undefined : open.sender,
    onDates: open.dates,
    // Without a client, the press goes to where one is chosen.
    onClient: hasClient ? open.client : focusClient,
    onPeriod: focusPeriod,
    period: invoice.period,
    currency: invoice.currency,
    reference: {
      value: carried.reference,
      onChange: (v) => set('reference', v),
    },
    notes: { value: draft.notes, onChange: (v) => set('notes', v) },
    /* The first line is the text every line prints unless typed itself, so
       typing there also lets its rate follow again. */
    summary: summary && {
      ...summary,
      onChange: (v, rate) => {
        set('summaryText', v);
        set(
          'summaryTexts',
          summary.texts.filter((t) => t.rate !== rate),
        );
      },
      onChangeAt: (rate, v) =>
        set('summaryTexts', [
          ...summary.texts.filter((t) => t.rate !== rate),
          { rate, text: v },
        ]),
    },
    schedules: offered && { offered, onChange: (v) => set('schedules', v) },
    charges: {
      list: draft.charges,
      onOpen: chargeDialog.show,
      onAdd: () => chargeDialog.show('new'),
    },
    expenses: {
      waiting: invoice.waiting,
      excluded: draft.excludedExpenseIds,
      onToggle: toggleExpense,
      onOpen: addExpense.show,
      onAdd: () => addExpense.show(undefined),
    },
    paymentMenu: (trigger) => (
      <PaymentMenu
        profiles={invoice.profiles}
        value={invoice.profile}
        onChange={(id) => set('paymentProfileId', id)}
        onNew={open.newProfile}
      >
        {trigger}
      </PaymentMenu>
    ),
  };
}

/** The client's own dialogs: its details, and an expense of its. */
function ClientDialogs({
  client,
  editing,
  onEditingChange,
  expenseDialog,
}: {
  client: Client | undefined;
  editing: boolean;
  onEditingChange: (open: boolean) => void;
  expenseDialog: ReturnType<typeof useDialog<Expense | undefined>>;
}) {
  const qc = useQueryClient();
  if (!client) return null;
  // Its rate prices the lines; a new or changed expense changes what is
  // billed, and a new one is ticked, since nothing excludes it.
  const reprice = () =>
    qc.invalidateQueries({ queryKey: keys.invoicePreview() });
  return (
    <>
      <ClientDialog
        open={editing}
        onOpenChange={onEditingChange}
        client={client}
        onSaved={reprice}
      />
      <ExpenseDialog
        open={expenseDialog.open}
        onOpenChange={expenseDialog.onOpenChange}
        client={client}
        expense={expenseDialog.subject}
        onSaved={reprice}
      />
    </>
  );
}

/** `key` `'new'` adds the charge; any other replaces the charge it names. */
const putCharge = (
  charges: DraftCharge[],
  key: string | undefined,
  charge: Charge,
): DraftCharge[] =>
  key === 'new'
    ? [...charges, { ...charge, key: crypto.randomUUID() }]
    : charges.map((c) => (c.key === key ? { ...charge, key: c.key } : c));

/** The dialog that adds a charge, or edits or removes the one pressed. */
function ChargeEditor({
  dialog,
  charges,
  onChange,
  currency,
}: {
  dialog: ReturnType<typeof useDialog<string>>;
  charges: DraftCharge[];
  onChange: (charges: DraftCharge[]) => void;
  currency: string;
}) {
  const key = dialog.subject;
  return (
    <ChargeDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      charge={charges.find((c) => c.key === key)}
      onSave={(charge) => onChange(putCharge(charges, key, charge))}
      onRemove={
        key !== 'new'
          ? () => onChange(charges.filter((c) => c.key !== key))
          : undefined
      }
      currency={currency}
    />
  );
}

/**
 * Which payment details the invoice prints, opened from the payment block:
 * each profile by name, with its bank and last four beneath so two at one
 * bank tell apart.
 */
function PaymentMenu({
  profiles,
  value,
  onChange,
  onNew,
  children,
}: {
  profiles: PaymentProfile[];
  value: PaymentProfile | null;
  onChange: (id: string) => void;
  onNew: () => void;
  /** The block, or its add button, that opens the menu. */
  children: React.ReactElement;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {profiles.length > 0 ? (
          <>
            <DropdownMenuRadioGroup
              value={value?.id ?? ''}
              onValueChange={onChange}
            >
              {profiles.map((p) => (
                <DropdownMenuRadioItem
                  key={p.id}
                  value={p.id}
                  className="items-start pl-8"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className="truncate">{p.name}</span>
                      {p.isDefault ? (
                        <span className="type-badge text-subtle">Default</span>
                      ) : null}
                    </span>
                    <span className="truncate type-support text-subtle">
                      {summarize(p)}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={onNew}>
          <Plus aria-hidden strokeWidth={2.25} />
          New payment details
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
