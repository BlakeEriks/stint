/**
 * Invoice line-item construction.
 *
 * Pure, so the preview a user approves and the invoice that gets issued are
 * built by the same code, from the rates `resolveRate()` computes.
 */

import { resolveRate, resolveRateSource, type RateSource } from './rates.ts';
import { daysBetweenKeys } from './stats.ts';
import { addDays, daysInMonth, localDateKey } from './calendar.ts';
import {
  lastEndedPeriod,
  type BillingSchedule,
  type Period,
} from './billing-period.ts';

/**
 * `summary` is one line of the user's own text for all the time, split only
 * by rate, so accounts payable reads a total rather than a breakdown. A rate's
 * line may carry its own text instead. `sub_client` is one line per
 * sub-client and rate, with the client's direct time under the client's name.
 */
export type GroupingMode =
  | 'summary'
  | 'entry'
  | 'task'
  | 'project'
  | 'sub_client'
  | 'day';

export interface BillableEntry {
  id: string;
  taskName: string;
  projectId: string | null;
  projectName: string | null;
  startedAt: string;
  durationSeconds: number;
  isBillable: boolean;
  rateOverride: number | null;
  projectRate: number | null;
  /** The project's sub-client; null or absent directly under the client. */
  subClientName?: string | null;
  subClientRate?: number | null;
  /** The invoiced client, which names the `sub_client` line for direct time. */
  clientName?: string | null;
  clientRate: number | null;
  userDefaultRate: number | null;
}

/**
 * What a line's quantity MEANS.
 *
 * `hour` prints its quantity and unit price; `fixed` is a flat amount — a
 * fee, a deposit, a retainer — whose quantity is always 1, printed as `1` x
 * the amount. Accounts payable checks every row as quantity x rate = amount,
 * and a row with blank cells is the one it cannot check.
 * `expense` is flat the same way, and is a reimbursement rather than a
 * service: it sits in its own section, carries the day it was paid, and is
 * never taxed.
 */
export type LineUnit = 'hour' | 'fixed' | 'expense';

/**
 * One line, whatever it charges for.
 *
 * `quantity x unitPrice = amount` for every line, so there is one arithmetic
 * path and no column that is meaningful only for one variant. Time lines
 * carry decimal hours; a fixed line carries 1.
 */
export interface LineItem {
  description: string;
  unit: LineUnit;
  quantity: number;
  unitPrice: number;
  amount: number;
  /** How the rate was derived. `manual` for anything the user typed. */
  rateSource: RateSource | 'manual';
  entryIds: string[];
  /** The day an expense was paid; expense lines only. */
  spentOn?: string;
  /** The expense an expense line bills; expense lines only. */
  expenseId?: string;
}

/** A charge the user entered by hand rather than one derived from time. */
export interface ManualLine {
  description: string;
  amount: number;
}

/** A cost the client reimburses, as stored and waiting to be billed. */
export interface ExpenseInput {
  id: string;
  spentOn: string;
  description: string;
  amount: number;
}

export interface InvoiceTotals {
  lineItems: LineItem[];
  /** Services — time and charges — and the base tax is charged on. */
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  /** Reimbursed expenses. Never taxed. */
  expensesSubtotal: number;
  total: number;
  entryCount: number;
  /** Billable entries with no rate at any level — these block generation. */
  unratedEntryIds: string[];
}

/** Money is rounded to cents exactly once, here. */
const cents = (n: number): number => Math.round(n * 100) / 100;

/**
 * Hundredths of an hour: the unit the document prints, and so the unit that
 * is billed. Rounded per entry, half up, which is what `round(s / 3600.0, 2)`
 * does in every rollup; `s / 36` is a correctly rounded division and its
 * halves are exact, so the two agree for every duration.
 */
export const hundredths = (seconds: number): number =>
  Math.round(Math.max(0, seconds) / 36);

/**
 * `quantity x unitPrice`, in integers until the last division, so a half
 * cent rounds as Postgres's numeric does rather than as a float guesses.
 */
const priced = (quantityHundredths: number, unitPrice: number): number =>
  // hundredths x cents = amount x 10,000; the first division leaves cents.
  Math.round((quantityHundredths * Math.round(unitPrice * 100)) / 100) / 100;

/** One entry's worth at `rate`: what a line billing it alone would charge. */
export const billedAmount = (seconds: number, rate: number): number =>
  priced(hundredths(seconds), rate);

/** A summary line's own text, by the rate it prints. */
export interface SummaryText {
  rate: number;
  text: string;
}

/** The key prefix of a `sub_client` line for time directly under the client. */
const DIRECT = '\0direct\0';

function describe(
  entry: BillableEntry,
  mode: GroupingMode,
  tz: string,
  rate: number,
  summaryText: string,
  summaryTexts: SummaryText[],
): string {
  switch (mode) {
    case 'summary':
      return summaryTexts.find((t) => t.rate === rate)?.text ?? summaryText;
    case 'entry':
    case 'task':
      return entry.taskName || 'Untitled';
    case 'project':
      return entry.projectName ?? 'Unassigned';
    case 'sub_client':
      return entry.subClientName ?? entry.clientName ?? 'Unassigned';
    case 'day':
      return localDateKey(new Date(entry.startedAt), tz);
  }
}

/**
 * Grouping key.
 *
 * The rate is ALWAYS part of the key, even when grouping by task or day: two
 * entries with the same name but different rates must never collapse into one
 * line, because the resulting line would misstate the rate being charged.
 */
function groupKey(
  entry: BillableEntry,
  mode: GroupingMode,
  rate: number,
  tz: string,
  summaryText: string,
  summaryTexts: SummaryText[],
): string {
  if (mode === 'entry') return entry.id;
  // Apart, so a sub-client named as its client is keeps its own line.
  if (mode === 'sub_client' && entry.subClientName == null)
    return `${DIRECT}${rate}`;
  return `${describe(entry, mode, tz, rate, summaryText, summaryTexts)}\0${rate}`;
}

/**
 * Builds line items from billable entries.
 *
 * Non-billable entries are excluded entirely — they never reach an invoice.
 * Entries with no resolvable rate are reported in `unratedEntryIds` rather
 * than silently billed at zero.
 */
export function buildLineItems(
  entries: BillableEntry[],
  opts: {
    groupingMode: GroupingMode;
    /** The one line's text in `summary` mode; ignored by the others. */
    summaryText?: string;
    /** In `summary` mode, the lines typed themselves, by rate. */
    summaryTexts?: SummaryText[];
    taxRate?: number;
    tz?: string;
    /** Flat charges the user entered: fees, deposits, retainers. */
    manualLines?: ManualLine[];
    /** Unbilled expenses to reimburse on this invoice. */
    expenses?: ExpenseInput[];
  },
): InvoiceTotals {
  const mode = opts.groupingMode;
  const tz = opts.tz ?? 'UTC';
  const taxRate = opts.taxRate ?? 0;
  const summaryText = opts.summaryText ?? '';
  const summaryTexts = opts.summaryTexts ?? [];

  const billable = entries.filter((e) => e.isBillable);
  const unratedEntryIds: string[] = [];
  const groups = new Map<string, LineItem>();
  /* Hours are rounded per ENTRY and summed in hundredths, so a line's
     quantity is exactly the sum of what each entry prints, and the total is
     the same however the lines are grouped: three 20-minute entries are
     0.33 h each and 0.99 h together, on one line or three. */
  const hundredthsByKey = new Map<string, number>();

  for (const entry of billable) {
    const ctx = {
      entryRateOverride: entry.rateOverride,
      projectRate: entry.projectRate,
      subClientRate: entry.subClientRate,
      clientRate: entry.clientRate,
      userDefaultRate: entry.userDefaultRate,
    };
    const rate = resolveRate(ctx);

    if (rate == null) {
      unratedEntryIds.push(entry.id);
      continue;
    }

    const key = groupKey(entry, mode, rate, tz, summaryText, summaryTexts);
    const existing = groups.get(key);

    hundredthsByKey.set(
      key,
      (hundredthsByKey.get(key) ?? 0) + hundredths(entry.durationSeconds),
    );

    if (existing) {
      existing.entryIds.push(entry.id);
    } else {
      groups.set(key, {
        description: describe(entry, mode, tz, rate, summaryText, summaryTexts),
        unit: 'hour',
        quantity: 0, // computed once the group is complete
        unitPrice: rate,
        amount: 0,
        rateSource: resolveRateSource(ctx),
        entryIds: [entry.id],
      });
    }
  }

  /* The amount is the printed quantity times the printed rate, to the cent,
     so the arithmetic a client checks on the document is the arithmetic that
     produced it. Every rollup prices its bucket the same way, from the same
     per-entry hours. A rate carrying cents can still put a
     grouped line a cent from its bucket, since rounding once over 0.66 h is
     not rounding twice over 0.33 h; `rates.test.ts` bounds that. */
  const timeLines = [...groups.entries()].map(([key, li]) => {
    const quantityHundredths = hundredthsByKey.get(key) ?? 0;
    return {
      ...li,
      direct: key.startsWith(DIRECT),
      quantity: quantityHundredths / 100,
      amount: priced(quantityHundredths, li.unitPrice),
    };
  });

  // Deterministic order, so identical inputs always produce an identical
  // invoice. 'entry' mode keeps the chronological order it was given, and a
  // summary's lines stay cheapest first however each is worded, so typing
  // one never moves it.
  if (mode === 'summary') {
    timeLines.sort((a, b) => a.unitPrice - b.unitPrice);
  } else if (mode !== 'entry') {
    // By sub-client, the client's own time closes the list.
    timeLines.sort(
      (a, b) =>
        Number(a.direct) - Number(b.direct) ||
        a.description.localeCompare(b.description) ||
        a.unitPrice - b.unitPrice,
    );
  }

  /* Manual lines follow the time lines, in the order given, and are never
     sorted in among them. A fee is a separate statement from the work, and
     interleaving it alphabetically would bury it. */
  const manualLines: LineItem[] = (opts.manualLines ?? []).map((m) => ({
    description: m.description,
    unit: 'fixed' as const,
    quantity: 1,
    unitPrice: cents(m.amount),
    amount: cents(m.amount),
    rateSource: 'manual' as const,
    entryIds: [],
  }));

  const serviceLines = [
    ...timeLines.map(({ direct: _, ...line }) => line),
    ...manualLines,
  ];

  /* Expenses go after every service line, oldest first, in a section of
     their own: a reimbursement is a pass-through, not work, so it is
     subtotalled apart and tax never reaches it. */
  const expenseLines: LineItem[] = [...(opts.expenses ?? [])]
    .sort(expensePrintOrder)
    .map((e) => ({
      description: e.description,
      unit: 'expense' as const,
      quantity: 1,
      unitPrice: cents(e.amount),
      amount: cents(e.amount),
      rateSource: 'manual' as const,
      entryIds: [],
      spentOn: e.spentOn,
      expenseId: e.id,
    }));

  const subtotal = cents(serviceLines.reduce((sum, li) => sum + li.amount, 0));
  const taxAmount = cents(subtotal * (taxRate / 100));
  const expensesSubtotal = cents(
    expenseLines.reduce((sum, li) => sum + li.amount, 0),
  );

  return {
    lineItems: [...serviceLines, ...expenseLines],
    subtotal,
    taxRate,
    taxAmount,
    expensesSubtotal,
    total: cents(subtotal + taxAmount + expensesSubtotal),
    entryCount: billable.length - unratedEntryIds.length,
    unratedEntryIds,
  };
}

/** `INV-0001` — zero-padded to 4, growing past 9999 rather than truncating. */
export function formatInvoiceNumber(prefix: string, sequence: number): string {
  return `${prefix}${String(sequence).padStart(4, '0')}`;
}

/**
 * `INV-0004 Jane Doe.pdf`: the client files invoices from many vendors, and
 * every one of them has an `INV-0004`.
 */
export function invoicePdfFilename(
  invoiceNumber: string,
  sender: string | null,
): string {
  return `${[invoiceNumber, sender].filter((s) => s?.trim()).join(' ')}.pdf`;
}

/**
 * The period a new invoice starts with, for `today` (`YYYY-MM-DD`): a
 * scheduled client's last ended period. Without a schedule, the month whose
 * last day is nearest, since a contractor bills a month just as it ends or
 * just after; equidistant, the earlier month wins.
 */
export function defaultInvoicePeriod(
  today: string,
  schedule: BillingSchedule | null = null,
): Period {
  if (schedule) return lastEndedPeriod(today, schedule);
  const [y = 0, m = 1, d = 1] = today.split('-').map(Number);
  const back = d;
  const ahead = daysInMonth(y, m) - d;
  const periodEnd =
    ahead < back ? addDays(today, ahead) : addDays(today, -back);
  return { periodStart: `${periodEnd.slice(0, 8)}01`, periodEnd };
}

/** The most days a user's or a client's payment terms may give. */
export const PAYMENT_TERMS_MAX_DAYS = 365;

/** Typed payment terms as days, or null unless a whole number in range. */
export function parseTermsDays(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const days = Number(t);
  return days <= PAYMENT_TERMS_MAX_DAYS ? days : null;
}

/** The terms an invoice prints, made from its own dates so the two agree. */
export function paymentTermsText(issueDate: string, dueDate: string): string {
  return termsForDays(daysBetweenKeys(issueDate, dueDate));
}

/** The terms `days` print as. */
export function termsForDays(days: number): string {
  return days === 0 ? 'Due on receipt' : `Net ${days}`;
}

/** The days in terms `termsForDays` wrote; null for any other text. */
export function termsDays(text: string | null): number | null {
  if (text === 'Due on receipt') return 0;
  const net = /^Net (\d{1,3})$/.exec(text ?? '');
  return net ? Number(net[1]) : null;
}

/**
 * An invoice's lines grouped by kind, in print order — time, fixed fees,
 * expenses — with each kind's total, leaving out a kind with none. Summed in
 * whole cents, so the totals add up to the invoice's own.
 */
export function linesByUnit<
  L extends { unit: LineUnit; amount: number | null },
>(lines: L[]) {
  return (['hour', 'fixed', 'expense'] as const)
    .map((unit) => {
      const items = lines.filter((l) => l.unit === unit);
      const total = items.reduce(
        (t, l) => t + Math.round((l.amount ?? 0) * 100),
        0,
      );
      return { unit, items, total: total / 100 };
    })
    .filter((k) => k.items.length > 0);
}

/** The order expenses print in: oldest first, the id breaking a tie so two
 *  on one day always print in the same order. */
export const expensePrintOrder = (
  a: { spentOn: string; id: string },
  b: { spentOn: string; id: string },
) => a.spentOn.localeCompare(b.spentOn) || a.id.localeCompare(b.id);
