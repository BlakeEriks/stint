import { periodName } from './billing-period.ts';
import { addDays } from './calendar.ts';
import { formatCurrency } from './format.ts';
import { daysBetweenKeys, OVERDUE_GRACE_DAYS } from './stats.ts';

/**
 * How long an inbox item is reminded after it appears. Long enough to cover
 * a missed daily run; short enough that the day reminders start, or are
 * turned back on, does not mail a backlog the inbox already shows.
 */
export const REMINDER_WINDOW_DAYS = 3;

/** At most this many reminders in 24 hours: half of Resend's free 100,
 *  so sign-in mail always has the rest. */
export const REMINDERS_PER_DAY = 50;

/** The inbox's `due` row, as `unbilledDue()` builds it. */
interface DueItem {
  clientId: string;
  clientName: string;
  amount: number;
  currency: string;
  periodStart: string;
  periodEnd: string;
}

/** The inbox's `overdue` row, as `buildOverdueInvoices()` builds it. */
interface OverdueItem {
  invoiceId: string;
  invoiceNumber: string;
  clientName: string | null;
  amount: number;
  currency: string;
  daysLate: number;
}

export interface Reminder {
  kind: 'due' | 'overdue';
  /** Which item, so it is sent once: the invoice, or the client's period. */
  ref: string;
  subject: string;
  body: string;
}

/** The reminders owed `today` for the inbox's due and overdue items: those
 *  that appeared within `REMINDER_WINDOW_DAYS`. */
export function invoiceReminders(
  items: { due: DueItem[]; overdue: OverdueItem[] },
  today: string,
): Reminder[] {
  const due = items.due
    .filter((d) => daysBetweenKeys(d.periodEnd, today) <= REMINDER_WINDOW_DAYS)
    .map((d): Reminder => {
      const period = periodName(d.periodStart, d.periodEnd);
      return {
        kind: 'due',
        ref: `${d.clientId}:${d.periodStart}`,
        subject: `${d.clientName}: ${period} is ready to invoice`,
        body: `${formatCurrency(d.amount, d.currency)} of work from ${period} is unbilled.`,
      };
    });
  const overdue = items.overdue
    .filter((i) => i.daysLate <= OVERDUE_GRACE_DAYS + REMINDER_WINDOW_DAYS)
    .map(
      (i): Reminder => ({
        kind: 'overdue',
        ref: i.invoiceId,
        subject: `${i.invoiceNumber}${i.clientName ? ` to ${i.clientName}` : ''} is ${i.daysLate} days late`,
        body: `${formatCurrency(i.amount, i.currency)}, due ${monthDay(addDays(today, -i.daysLate))}, isn’t marked paid.`,
      }),
    );
  return [...due, ...overdue];
}

/** "Nov 24", for a `YYYY-MM-DD` date. */
function monthDay(date: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}
