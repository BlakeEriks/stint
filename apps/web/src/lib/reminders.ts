import type { SupabaseClient } from '@supabase/supabase-js';
import {
  billingZone,
  invoiceReminders,
  localDateKey,
  type Reminder,
  REMINDERS_PER_DAY,
} from '@stint/core';
import { buildDue, loadDueRows } from '@/lib/inbox-due';
import { sendMail } from '@/lib/mail';
import { reminderEmail } from '@/lib/reminder-email';

/**
 * Emails every account with reminders on about its fresh `due` and
 * `overdue` inbox items, each once, and answers how many went. Stops at
 * `REMINDERS_PER_DAY` in 24 hours across all accounts; what is left goes
 * on the next run. A
 * refused send is given back for the next run and the rest still go; the
 * run then throws with every refusal.
 */
export async function sendReminders(
  db: SupabaseClient,
  now: Date,
  origin: string,
): Promise<number> {
  const { data, error } = await db.rpc('reminder_recipients');
  if (error) throw error;
  let sent = 0;
  const refused: unknown[] = [];
  for (const { user_id: userId, email } of (data ?? []) as {
    user_id: string;
    email: string;
  }[]) {
    for (const r of await remindersFor(db, userId, now)) {
      const outcome = await claim(db, userId, r);
      if (outcome === 'limit') return finish(sent, refused);
      if (outcome === 'sent') continue;
      try {
        await sendMail({
          to: email,
          subject: r.subject,
          ...reminderEmail(r, origin),
          idempotencyKey: `${userId}:${r.kind}:${r.ref}`,
        });
        sent += 1;
      } catch (e) {
        await release(db, userId, r);
        refused.push(e);
      }
    }
  }
  return finish(sent, refused);
}

function finish(sent: number, refused: unknown[]): number {
  if (refused.length)
    throw new AggregateError(refused, `${refused.length} reminders refused`);
  return sent;
}

/** The account's reminders owed today. With no request to take a zone
 *  from, both kinds are read in its billing zone, or UTC. */
async function remindersFor(
  db: SupabaseClient,
  userId: string,
  now: Date,
): Promise<Reminder[]> {
  const rows = await loadDueRows(db, userId, now);
  const tz = billingZone(rows.settings, 'UTC');
  const due = buildDue(
    rows,
    rows.invoices.map((i) => ({ ...i, total: i.total ?? 0 })),
    tz,
    now,
  );
  return invoiceReminders(
    { due: due.unbilledDue, overdue: due.overdueInvoices },
    localDateKey(now, tz),
  );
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
