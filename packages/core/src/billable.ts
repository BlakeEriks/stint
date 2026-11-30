/**
 * What an invoice bills, over plain rows. The route queries narrowly and
 * then applies these; the fake API (`apps/web/src/mocks/derive.ts`) applies
 * them to its arrays, so a rule changed here changes both.
 */
import { addDays, localDateKey, startOfLocalDate } from './calendar.ts';
import type { ExpenseInput } from './invoice.ts';

/**
 * The zone an invoice reads its period, issue date and due date in: the
 * account's billing zone, else the device's. A traveller's device zone would
 * move work near midnight between invoices, so it is only the fallback for an
 * account that has never set one.
 */
export function billingZone<Device extends string | undefined>(
  account: { billingTimeZone?: string | null } | null | undefined,
  device: Device,
): string | Device {
  return account?.billingTimeZone ?? device;
}

/**
 * The instants a period of local dates covers: from its first day's start to
 * the start of the day after its last. A user picks "September" on a wall
 * calendar, and the invoice groups by local day, so a UTC window would drop
 * or borrow an evening at each end. The end steps the calendar, not 24
 * hours, since a day with a DST change is 23 or 25 hours long.
 */
export function billingWindow(
  periodStart: string,
  periodEnd: string,
  tz: string,
) {
  return {
    start: startOfLocalDate(periodStart, tz),
    end: startOfLocalDate(addDays(periodEnd, 1), tz),
  };
}

/** Whether an invoice for the window bills the entry: stopped, since time
    still accruing can't be billed, billed nowhere yet, and started in it. */
export function isBillableEntry(
  e: {
    invoiceId: string | null;
    invoicedElsewhere: boolean;
    endedAt: string | null;
    startedAt: string;
  },
  window: { start: Date; end: Date },
): boolean {
  const started = new Date(e.startedAt).getTime();
  return (
    e.invoiceId === null &&
    !e.invoicedElsewhere &&
    e.endedAt !== null &&
    started >= window.start.getTime() &&
    started < window.end.getTime()
  );
}

/**
 * The first day New invoice looks for unbilled work before `periodStart`:
 * the day after the end of the client's latest invoice starting before it.
 * Null with no such invoice, since a first invoice has no gap to catch, and
 * null when that invoice reaches the period, since what it left out is its
 * own business, and a second invoice over it is worse. `invoices` are the
 * client's non-void ones.
 */
export function earlierWorkFrom(
  periodStart: string,
  invoices: { periodStart: string; periodEnd: string }[],
) {
  const last = invoices
    .filter((i) => i.periodStart < periodStart)
    .map((i) => i.periodEnd)
    .sort()
    .at(-1);
  if (!last) return null;
  return last < addDays(periodStart, -1) ? addDays(last, 1) : null;
}

/**
 * What New invoice offers of the billable entries no draft holds, dated
 * from `earlierWorkFrom()` to the period: the count and dates, each entry
 * dated by its day in `tz`. Null when there are none.
 */
export function earlierWork(entries: { startedAt: string }[], tz: string) {
  if (entries.length === 0) return null;
  const days = entries
    .map((e) => localDateKey(new Date(e.startedAt), tz))
    .sort();
  return { entryCount: days.length, from: days[0]!, to: days.at(-1)! };
}

/**
 * Of the entries the period would bill, those another draft holds, counted
 * by draft in sequence, since a changed prefix leaves the numbers' text out
 * of order: New invoice says where the period's work went.
 * The edited draft's are its own lines, so it is never one of them. Null
 * when there are none.
 */
export function heldWork(
  entries: { draftId: string | null }[],
  drafts: { id: string; invoiceNumber: string; sequenceNo: number }[],
  draftId?: string,
) {
  const holders = drafts
    .filter((d) => d.id !== draftId)
    .sort((a, b) => a.sequenceNo - b.sequenceNo)
    .map(({ id, invoiceNumber }) => ({
      id,
      invoiceNumber,
      entryCount: entries.filter((e) => e.draftId === id).length,
    }))
    .filter((d) => d.entryCount > 0);
  if (holders.length === 0) return null;
  return {
    entryCount: holders.reduce((n, d) => n + d.entryCount, 0),
    drafts: holders,
  };
}

export interface ExpenseRow {
  id: string;
  recurring: boolean;
  /** Null only for a recurring expense, which has no date of its own. */
  spentOn: string | null;
  description: string;
  amount: number;
  invoiceId: string | null;
  /** The draft holding it; a recurring expense is never held. */
  draftId: string | null;
}

/**
 * What a draft bills of the client's unbilled expenses: every recurring one
 * it didn't leave off, and of the one-offs, those it `held`, else those a
 * build takes: held by no other draft, dated by the period's end, and not
 * left off. An earlier month's one-off is included, so one missed invoice
 * does not strand a reimbursement.
 *
 * A recurring line takes the period's last day, the date the invoice claims
 * to cover; `recurring` tells the caller not to hold or claim it, since it
 * bills again on the next invoice.
 */
export function billableExpenses(
  rows: ExpenseRow[],
  draft: { id?: string; periodEnd: string; excludedExpenseIds: string[] },
  held: boolean,
): Array<ExpenseInput & { recurring: boolean }> {
  const mine = (r: ExpenseRow) => draft.id != null && r.draftId === draft.id;
  return rows
    .filter((r) => r.invoiceId === null)
    .filter((r) => !draft.excludedExpenseIds.includes(r.id))
    .filter((r) => {
      if (r.recurring) return true;
      if (held) return mine(r);
      return (r.draftId === null || mine(r)) && r.spentOn! <= draft.periodEnd;
    })
    .map((r) => ({
      id: r.id,
      recurring: r.recurring,
      spentOn: r.spentOn ?? draft.periodEnd,
      description: r.description,
      amount: r.amount,
    }));
}

/** The instant a "billed elsewhere through" date ends: the start of the
    next local day, or null for no date. */
export function billedThroughEnd(through: string | null, tz: string) {
  return through ? startOfLocalDate(addDays(through, 1), tz) : null;
}

interface ElsewhereEntry {
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  invoicedElsewhere: boolean;
}

/**
 * A client's entries on no invoice, against a "billed elsewhere through"
 * date: those setting it marks (unmarked, stopped, starting on or before
 * it), those it unmarks (marked, after it, or every one with no date), and
 * the date it reads as now, the day the last marked one starts on.
 */
export function billedElsewhere<E extends ElsewhereEntry>(
  entries: readonly E[],
  through: string | null,
  tz: string,
) {
  const end = billedThroughEnd(through, tz)?.getTime() ?? null;
  const at = (e: E) => new Date(e.startedAt).getTime();
  const before = (e: E) => end !== null && at(e) < end;
  const marked = entries.filter((e) => e.invoicedElsewhere);
  const last = marked.reduce((m, e) => Math.max(m, at(e)), 0);
  return {
    through: marked.length ? localDateKey(new Date(last), tz) : null,
    marks: entries.filter(
      (e) => !e.invoicedElsewhere && e.endedAt !== null && before(e),
    ),
    unmarks: marked.filter((e) => !before(e)),
  };
}

/** How many entries, and their seconds, as a confirmation counts them. */
export function countEntries(entries: readonly ElsewhereEntry[]) {
  return {
    entries: entries.length,
    seconds: entries.reduce((sum, e) => sum + (e.durationSeconds ?? 0), 0),
  };
}
