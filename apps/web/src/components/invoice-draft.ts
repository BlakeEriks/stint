import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  useOptimisticMutation,
  keys,
  invalidateEntryData,
} from '@stint/client';
import {
  addDays,
  buildPaymentDetails,
  billingZone,
  defaultInvoicePeriod,
  attachedSchedules,
  offeredSchedules,
  formatInvoiceNumber,
  localDateKey,
  resolvePaymentProfile,
  billableExpenses,
  expensePrintOrder,
  type Period,
  type ScheduleKind,
  type SummaryText,
} from '@stint/core';
import { timeZone as tz } from '@/lib/client/use-timer';
import {
  api,
  type Client,
  type Expense,
  type GroupingMode,
  type Invoice,
  type InvoicePreview,
  type PaymentProfile,
  type Settings,
} from '@/lib/client/api';
import type { Charge } from './charge-dialog';
import { missingBusiness } from './business-dialog';

/** How long typing settles before the server is asked again. */
const SETTLE_MS = 400;

/** A charge on this invoice, keyed so the list can say which to edit. */
export type DraftCharge = Charge & { key: string };

export interface Draft {
  clientId: string;
  /** `null` until the user edits either date, so the period follows the
   *  client's billing schedule. */
  periodStart: string | null;
  periodEnd: string | null;
  /** `null` until the user picks one, so it follows the payment terms the
   *  invoice prints. */
  dueDate: string | null;
  /** Printed on this invoice only; blank prints nothing. */
  notes: string;
  /* These four are `null` until the user sets them, so they follow the
     client's last invoice. */
  /** The PO, contract or SOW. It decides no line, so it never asks the
   *  server again. */
  reference: string | null;
  groupingMode: GroupingMode | null;
  /** The one line's text with `summary`. */
  summaryText: string | null;
  /** With `summary`, the lines typed their own text, by rate. */
  summaryTexts: SummaryText[] | null;
  /** Supporting detail to attach, which the grouping may not offer. */
  schedules: ScheduleKind[] | null;
  charges: DraftCharge[];
  /** Waiting expenses left off this invoice. They keep waiting. */
  excludedExpenseIds: string[];
  /** The payment details picked here; '' prints the client's, else the
   *  default. */
  paymentProfileId: string;
}

const EMPTY: Draft = {
  clientId: '',
  periodStart: null,
  periodEnd: null,
  dueDate: null,
  reference: null,
  notes: '',
  groupingMode: null,
  summaryText: null,
  summaryTexts: null,
  schedules: null,
  charges: [],
  excludedExpenseIds: [],
  paymentProfileId: '',
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (d: string | null): d is string =>
  d !== null &&
  DATE.test(d) &&
  new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

/**
 * The draft a link opens with: `?client=…&from=…&to=…`, as the Inbox's row
 * for a client ready to invoice sends. A client not in `clients`,
 * or dates that aren't a period, are left out, so the form opens as usual.
 */
export function linkedDraft(
  params: URLSearchParams,
  clients: Pick<Client, 'id'>[],
): Draft {
  const client = params.get('client');
  const from = params.get('from');
  const to = params.get('to');
  const period = isDate(from) && isDate(to) && from <= to;
  return {
    ...EMPTY,
    clientId: clients.some((c) => c.id === client) ? client! : '',
    periodStart: period ? from : null,
    periodEnd: period ? to : null,
  };
}

/** A draft as `GET /invoices/:id` answers it, which an edit opens. */
export type Edited = Awaited<ReturnType<typeof api.invoice>>;

/** Payment details compared by content: Postgres stores them as jsonb,
 *  which keeps no key order. */
const canonical = (v: unknown) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort())
      : x,
  );

/** The form as the draft left it. Its payment details are the profile that
 *  renders them still, else '' to keep them as they were frozen. */
export function draftOf(inv: Edited, profiles: PaymentProfile[]): Draft {
  const summary = inv.groupingMode === 'summary';
  const frozen = canonical(inv.paymentDetails);
  return {
    clientId: inv.clientId,
    periodStart: inv.periodStart,
    periodEnd: inv.periodEnd,
    dueDate: inv.choices?.dueDate ?? null,
    reference: inv.reference ?? '',
    notes: inv.notes ?? '',
    groupingMode: inv.groupingMode,
    // Left to carry, as on New invoice, should a summary be picked.
    summaryText: summary ? (inv.summaryText ?? '') : null,
    summaryTexts: summary ? inv.summaryTexts : null,
    schedules: attachedSchedules(inv.supportingDetail),
    charges: (inv.choices?.manualLines ?? []).map((l) => ({
      ...l,
      key: crypto.randomUUID(),
    })),
    excludedExpenseIds: inv.choices?.excludedExpenseIds ?? [],
    paymentProfileId:
      profiles.find(
        (p) =>
          canonical(
            buildPaymentDetails(p, { invoiceNumber: inv.invoiceNumber }),
          ) === frozen,
      )?.id ?? '',
  };
}

/** The period the user set, else the client's default for `today`. */
function periodOf(
  draft: Draft,
  client: Client | undefined,
  today: string,
): Period {
  const suggested = defaultInvoicePeriod(today, client?.billingSchedule);
  return {
    periodStart: draft.periodStart ?? suggested.periodStart,
    periodEnd: draft.periodEnd ?? suggested.periodEnd,
  };
}

/** What a client's last invoice carries into the next, so a monthly invoice
 *  isn't retyped. A first invoice is one summary line: itemizing is the
 *  exception. Its text starts shown in the field, so it is the user's to
 *  change, never filled in at save. */
const carriedFrom = (last: Invoice | undefined) => ({
  groupingMode: last?.groupingMode ?? 'summary',
  summaryText: last?.summaryText ?? 'Contracting services',
  summaryTexts: last?.summaryTexts ?? [],
  schedules: attachedSchedules(last?.supportingDetail ?? null),
  reference: last?.reference ?? '',
});

/** What the draft takes from the client's last invoice until the user sets
 *  its own, whether that invoice has answered yet, and the summary line the
 *  page edits once it has. */
function useCarried(draft: Draft) {
  const lastInvoice = useQuery({
    queryKey: [...keys.invoices(), { clientId: draft.clientId }],
    queryFn: () => api.invoices({ clientId: draft.clientId }),
    enabled: draft.clientId !== '',
    select: (r) => r.invoices.find((i) => i.status !== 'void'),
  });
  const carried = carriedFrom(lastInvoice.data);
  const groupingMode = draft.groupingMode ?? carried.groupingMode;
  const lastPending = draft.clientId !== '' && lastInvoice.isPending;
  const summaryText = draft.summaryText ?? carried.summaryText;
  const summaryTexts = draft.summaryTexts ?? carried.summaryTexts;
  return {
    lastPending,
    groupingMode,
    summaryText,
    summaryTexts,
    summary:
      !lastPending && groupingMode === 'summary'
        ? { value: summaryText, texts: summaryTexts }
        : undefined,
    reference: draft.reference ?? carried.reference,
    // A table the grouping already prints is left out, not unticked: it
    // comes back with a grouping that doesn't.
    schedules: (draft.schedules ?? carried.schedules).filter((k) =>
      offeredSchedules(groupingMode).includes(k),
    ),
  };
}

/** What this invoice can bill of the client's expenses, ticked or not, in
 *  the order its lines print: the server's rule, so a one-off another draft
 *  holds is not offered. */
function useWaitingExpenses(
  clientId: string,
  periodEnd: string,
  draftId: string | undefined,
) {
  const { data } = useQuery({
    queryKey: [...keys.expenses(), { clientId, status: 'unbilled' }],
    queryFn: () => api.expenses({ clientId, status: 'unbilled' }),
    enabled: clientId !== '',
    select: (r) => r.expenses,
  });
  const all = data ?? [];
  const billable = billableExpenses(
    all,
    { id: draftId, periodEnd, excludedExpenseIds: [] },
    false,
  );
  return billable
    .sort(expensePrintOrder)
    .map((b) => all.find((e) => e.id === b.id) as Expense);
}

/**
 * The server's answer for `billed`, asked once typing settles. `current` is
 * that answer while a client is chosen; `updating` says it may not match the
 * form.
 */
function useLivePreview(
  billed: Parameters<typeof api.previewInvoice>[0],
  clientId: string,
) {
  const chosen = clientId !== '';
  const settled = useSettled(billed, SETTLE_MS);
  /* A query rather than a press: it writes nothing, so an answer that no
     longer matches the form is simply dropped, and the last one stays on
     screen until the next lands. */
  const preview = useQuery({
    queryKey: keys.invoicePreview(settled),
    queryFn: () => api.previewInvoice(settled),
    enabled: settled.clientId !== '',
    placeholderData: keepPreviousData,
  });
  const updating =
    chosen &&
    (JSON.stringify(billed) !== JSON.stringify(settled) ||
      preview.isFetching ||
      preview.isPlaceholderData);
  /* Another client's answer, held over a switch, is never shown under this
     one: its expense ticks would exclude that client's ids from this. */
  const current =
    preview.data?.clientId === clientId ? preview.data : undefined;
  return { preview, current, updating };
}

/** The number Save draft takes, and the due date the client's payment terms,
 *  else the user's, set from `issued`; both '' until the settings answer. */
function fromSettings(
  settings: Settings | undefined,
  issued: string,
  client: Client | undefined,
) {
  if (!settings) return { number: '', termsDue: '' };
  return {
    number: formatInvoiceNumber(
      settings.invoiceNumberPrefix,
      settings.nextInvoiceNumber,
    ),
    termsDue: addDays(
      issued,
      client?.paymentTermsDays ?? settings.paymentTermsDays,
    ),
  };
}

/** `value` once it has stopped changing for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  const key = JSON.stringify(value);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on content, not identity
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [key, ms]);
  return settled;
}

/** A profile list with `p` in it, once. */
const withProfile =
  (p: PaymentProfile) =>
  (d: { paymentProfiles: PaymentProfile[] } | undefined) =>
    d && !d.paymentProfiles.some((x) => x.id === p.id)
      ? { ...d, paymentProfiles: [...d.paymentProfiles, p] }
      : d;

/** The payment details the page prints, and the profile they come from. A
    draft whose details no profile renders now keeps them until another is
    picked. */
function paymentOf({
  editing,
  picked,
  profiles,
  client,
  number,
}: {
  editing: Edited | undefined;
  picked: string;
  profiles: PaymentProfile[];
  client: Client | undefined;
  number: string;
}) {
  if (editing && picked === '')
    return { profile: null, payment: editing.paymentDetails ?? null };
  const profile =
    profiles.find((p) => p.id === picked) ??
    resolvePaymentProfile(profiles, {
      clientProfileId: client?.paymentProfileId,
      defaultProfileId: profiles.find((p) => p.isDefault)?.id,
    });
  return {
    profile,
    payment: buildPaymentDetails(profile, { invoiceNumber: number }),
  };
}

/**
 * Whether Save draft can be pressed, and why not when the user can fix it.
 * Saving freezes what the card shows, so it waits for a current answer
 * from the server.
 */
function saveState(s: {
  hasClient: boolean;
  /** Due is before the issue date, which the server refuses. */
  earlyDue: boolean;
  /** The server's answer for this client; `undefined` before one. */
  preview: Pick<InvoicePreview, 'unratedEntryIds' | 'lineItems'> | undefined;
  /** The form has changed since the answer, or the server is recomputing. */
  updating: boolean;
  failed: boolean;
  /** Due follows the settings' terms; without them it would be sent blank. */
  hasSettings: boolean;
  /** The server refuses an invoice with no sender; the notice says why. */
  hasSender: boolean;
  saving: boolean;
  groupingMode: GroupingMode;
  summaryText: string;
}) {
  /* A blank line the server printed: a rate's own text cleared. One for a
     rate the period no longer bills prints nothing, so it blocks nothing. */
  const noSummaryText =
    s.groupingMode === 'summary' &&
    (s.summaryText.trim() === '' ||
      (s.preview?.lineItems ?? []).some(
        (li) => li.unit === 'hour' && li.description.trim() === '',
      ));
  const blocked = blockedBy({ ...s, noSummaryText });
  const canSave =
    blocked === null &&
    s.preview !== undefined &&
    s.hasSettings &&
    !s.updating &&
    !s.saving;
  return { canSave, noSummaryText, blocked };
}

/** What the user must fix before the form can be saved, said after "It
 *  can't be saved yet:"; null when only the server's answer is awaited. */
function blockedBy(s: {
  hasClient: boolean;
  hasSender: boolean;
  earlyDue: boolean;
  failed: boolean;
  noSummaryText: boolean;
  preview: Pick<InvoicePreview, 'unratedEntryIds'> | undefined;
}): string | null {
  if (!s.hasClient) return 'choose a client.';
  if (!s.hasSender) return 'add your business name and email.';
  const unrated = s.preview?.unratedEntryIds.length ?? 0;
  if (unrated > 0)
    return `${unrated} entr${unrated === 1 ? 'y has' : 'ies have'} no rate.`;
  if (s.noSummaryText) return 'give the summary line its text.';
  if (s.earlyDue) return "due can't be before the issue date.";
  if (s.failed) return "the preview couldn't be built.";
  return null;
}

/** The invoice being made or edited, which the page draws. */
export type InvoiceDraft = ReturnType<typeof useInvoiceDraft>;

/**
 * What the invoice is, apart from how the page draws it: the draft the user
 * types, what it carries and derives, the server's answer for it, and the
 * press that saves it. `editing` is the draft being edited, if any.
 */
export function useInvoiceDraft(editing?: Edited, initial: Draft = EMPTY) {
  const router = useRouter();
  const qc = useQueryClient();

  const [draft, setDraft] = useState<Draft>(initial);
  /* Read once: a form left open past midnight keeps the dates it showed
     rather than moving them to the next period unseen. */
  const [opened] = useState(() => new Date());
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const clients =
    useQuery({ queryKey: keys.clients(), queryFn: () => api.clients() }).data
      ?.clients ?? [];
  const client = clients.find((c) => c.id === draft.clientId);
  const { data: settings } = useQuery({
    queryKey: keys.settings(),
    queryFn: () => api.settings(),
  });
  const noSender = missingBusiness(settings);
  // Today on the account's billing calendar, as the server dates it.
  const issued = localDateKey(opened, billingZone(settings, tz));
  const profiles =
    useQuery({
      queryKey: keys.paymentProfiles(),
      queryFn: () => api.paymentProfiles(),
    }).data?.paymentProfiles ?? [];

  const carried = useCarried(draft);
  const { lastPending, groupingMode, summaryText, summaryTexts } = carried;
  const period = periodOf(draft, client, issued);
  const waiting = useWaitingExpenses(
    draft.clientId,
    period.periodEnd,
    editing?.id,
  );

  /* Only what decides the lines is sent, so a due date or a tick never asks
     the server again. */
  const billed = {
    // No client until the last invoice has answered, so no preview is asked
    // for in a grouping it is about to change.
    clientId: lastPending ? '' : draft.clientId,
    ...period,
    groupingMode,
    summaryText,
    summaryTexts,
    tz,
    manualLines: draft.charges.map(({ description, amount }) => ({
      description,
      amount,
    })),
    excludedExpenseIds: draft.excludedExpenseIds,
  };
  const { preview, current, updating } = useLivePreview(
    // Priced as itself, so it keeps the expenses it shows.
    { ...billed, draftId: editing?.id },
    draft.clientId,
  );

  const terms = fromSettings(settings, issued, client);
  const number = editing?.invoiceNumber ?? terms.number;
  const due = draft.dueDate ?? terms.termsDue;
  const earlyDue = due !== '' && due < issued;

  const { profile, payment } = paymentOf({
    editing,
    picked: draft.paymentProfileId,
    profiles,
    client,
    number,
  });

  const save = useOptimisticMutation({
    queryKey: () => keys.invoices(),
    inline: true,
    // The draft holds its entries and expenses, so no other draft or
    // preview offers them.
    invalidate: (qc) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: keys.invoices() }),
        qc.invalidateQueries({ queryKey: keys.expenses() }),
        invalidateEntryData(qc),
      ]),
    /* `to` is where a press from the leave dialog was going; the form's own
       press opens the draft. */
    mutationFn: (_to?: string) => {
      const choices = {
        ...billed,
        // A blank is a line cleared for a rate the period no longer bills.
        summaryTexts: summaryTexts.filter((t) => t.text.trim() !== ''),
        schedules: carried.schedules,
        // Only a typed one: otherwise the terms date it from the day it is
        // sent.
        dueDate: draft.dueDate ?? undefined,
        reference: carried.reference.trim() || undefined,
        notes: draft.notes.trim() || undefined,
        // The profile the card shows, frozen as it is now; none keeps a
        // draft's.
        paymentProfileId: profile?.id,
      };
      return editing
        ? api.updateDraft(editing.id, choices)
        : api.createInvoice(choices);
    },
    onSuccess: (invoice, to) => {
      router.push(to ?? `/invoices/${invoice.id}`);
    },
  });

  const { canSave, noSummaryText, blocked } = saveState({
    hasClient: draft.clientId !== '',
    earlyDue,
    preview: current,
    updating,
    failed: preview.isError,
    hasSettings: settings !== undefined,
    hasSender: !noSender,
    saving: save.isPending,
    groupingMode,
    summaryText,
  });

  return {
    editing,
    draft,
    setDraft,
    set,
    changed: JSON.stringify(draft) !== JSON.stringify(initial),
    clients,
    client,
    settings,
    noSender,
    issued,
    profiles,
    carried,
    period,
    waiting,
    preview: current,
    updating,
    error: save.error ?? preview.error,
    number,
    due,
    earlyDue,
    profile,
    payment,
    currency: client?.currency ?? settings?.currency ?? 'USD',
    save,
    canSave,
    noSummaryText,
    blocked,
    // An unchanged Due keeps following the terms.
    setDue: (d: string) => d !== due && set('dueDate', d),
    /** Into the list at once: until the refetch lands, a pick the list
        lacks would fall back to another profile, and Save draft would
        freeze that one. */
    addProfile: (p: PaymentProfile) => {
      qc.setQueryData(keys.paymentProfiles(), withProfile(p));
      set('paymentProfileId', p.id);
    },
    startFrom: (from: string) =>
      setDraft((d) => ({
        ...d,
        periodStart: from,
        periodEnd: period.periodEnd,
      })),
  };
}
