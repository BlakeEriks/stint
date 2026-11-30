import type { SupabaseClient } from '@supabase/supabase-js';
import {
  addDays,
  billingZone,
  buildOverdueInvoices,
  invoiceReminders,
  localDateKey,
  OVERDUE_GRACE_DAYS,
  type Reminder,
  REMINDERS_PER_DAY,
  unbilledDue,
} from '@stint/core';
import { sendMail } from '@/lib/mail';
import { reminderEmail } from '@/lib/reminder-email';
import {
  HOME_SETTINGS_COLUMNS,
  INVOICE_COLUMNS,
  ISSUED_PERIOD_COLUMNS,
  type IssuedPeriodRow,
  PROJECT_NAME_COLUMNS,
  type ProjectNameRow,
  SCHEDULED_CLIENT_COLUMNS,
  type ScheduledClientRow,
  type InvoiceRow,
  toHomeSettings,
  toInvoicePeriod,
  toIssuedPeriod,
  toScheduledClient,
  toUninvoicedEntry,
  UNINVOICED_ENTRY_COLUMNS,
  type UninvoicedEntryRow,
} from '@/lib/rows';
import { selectAll } from '@/lib/select-all';

/**
 * Emails every account with reminders on about its fresh `due` and
 * `overdue` inbox items, each once, and answers how many went. Stops at
 * `REMINDERS_PER_DAY` in 24 hours; what is left goes on the next run.
 *
 * `db` is the service client, which bypasses RLS, so every read below names
 * its account.
 */
export async function sendReminders(
  db: SupabaseClient,
  now: Date,
  origin: string,
): Promise<number> {
  const { data, error } = await db.rpc('reminder_recipients');
  if (error) throw error;
  let sent = 0;
  for (const { user_id: userId, email } of (data ?? []) as {
    user_id: string;
    email: string;
  }[]) {
    for (const r of await remindersFor(db, userId, now)) {
      const outcome = await claim(db, userId, r);
      if (outcome === 'limit') return sent;
      if (outcome === 'sent') continue;
      try {
        await sendMail({
          to: email,
          subject: r.subject,
          ...reminderEmail(r, origin),
          idempotencyKey: `${userId}:${r.kind}:${r.ref}`,
        });
      } catch (e) {
        await release(db, userId, r);
        throw e;
      }
      sent += 1;
    }
  }
  return sent;
}

/** The account's reminders owed today, read in its billing zone. */
async function remindersFor(
  db: SupabaseClient,
  userId: string,
  now: Date,
): Promise<Reminder[]> {
  const rows = await loadRows(db, userId);
  const settings = toHomeSettings(rows.settings);
  const tz = billingZone(settings, 'UTC');
  const today = localDateKey(now, tz);
  const projectOf = new Map(rows.projects.map((p) => [p.id, p]));
  /* The name each invoice was sent with, so an archived client's still
     reads. */
  const names = new Map(rows.invoices.map((i) => [i.client_id, i.client_name]));
  return invoiceReminders(
    {
      due: unbilledDue(
        {
          clients: rows.clients.map((c) =>
            toScheduledClient(c, settings.currency),
          ),
          entries: rows.entries.map((e) => toUninvoicedEntry(e, projectOf)),
          invoices: [
            ...rows.invoices.map(toInvoicePeriod),
            ...rows.issued.map(toIssuedPeriod),
          ],
          defaultRate: settings.defaultHourlyRate,
        },
        today,
        tz,
      ),
      overdue: buildOverdueInvoices(
        rows.invoices.map((i) => ({ ...i, total: i.total ?? 0 })),
        names,
        settings.currency,
        today,
        addDays(today, -OVERDUE_GRACE_DAYS),
      ),
    },
    today,
  );
}

/** The rows the inbox's `due` and `overdue` items are built from, as
 *  `readStats()` reads them, for one account. */
async function loadRows(db: SupabaseClient, userId: string) {
  const [settings, clients, invoices, issued, projects, entries] =
    await Promise.all([
      db
        .from('user_settings')
        .select(HOME_SETTINGS_COLUMNS)
        .eq('user_id', userId)
        .maybeSingle(),
      db
        .from('clients')
        .select(SCHEDULED_CLIENT_COLUMNS)
        .eq('user_id', userId)
        .is('archived_at', null),
      db
        .from('invoices')
        .select(INVOICE_COLUMNS)
        .eq('user_id', userId)
        .in('status', ['sent', 'draft']),
      db
        .from('invoices')
        .select(ISSUED_PERIOD_COLUMNS)
        .eq('user_id', userId)
        .in('status', ['sent', 'paid']),
      db.from('projects').select(PROJECT_NAME_COLUMNS).eq('user_id', userId),
      selectAll<UninvoicedEntryRow>(() =>
        db
          .from('time_entries')
          .select(UNINVOICED_ENTRY_COLUMNS)
          .eq('user_id', userId)
          .is('invoice_id', null)
          .eq('invoiced_elsewhere', false)
          .not('ended_at', 'is', null),
      ),
    ]);
  for (const r of [settings, clients, invoices, issued, projects])
    if (r.error) throw r.error;
  return {
    settings: settings.data,
    clients: (clients.data ?? []) as ScheduledClientRow[],
    invoices: (invoices.data ?? []) as InvoiceRow[],
    issued: (issued.data ?? []) as IssuedPeriodRow[],
    projects: (projects.data ?? []) as ProjectNameRow[],
    entries,
  };
}

async function claim(db: SupabaseClient, userId: string, r: Reminder) {
  const { data, error } = await db.rpc('claim_reminder', {
    p_user_id: userId,
    p_kind: r.kind,
    p_ref: r.ref,
    p_limit: REMINDERS_PER_DAY,
  });
  if (error) throw error;
  return (data as { outcome: 'claimed' | 'sent' | 'limit' }[])[0]?.outcome;
}

async function release(db: SupabaseClient, userId: string, r: Reminder) {
  const { error } = await db.rpc('release_reminder', {
    p_user_id: userId,
    p_kind: r.kind,
    p_ref: r.ref,
  });
  if (error) throw error;
}
