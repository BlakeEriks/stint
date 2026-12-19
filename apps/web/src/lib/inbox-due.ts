import type { SupabaseClient } from '@supabase/supabase-js';
import {
  billingZone,
  buildOverdueInvoices,
  clientNamesFrom,
  type InvoiceRow,
  localDateKey,
  OVERDUE_GRACE_DAYS,
  startOfLocalDayOffset,
  type UnbilledRow,
  unbilledDue,
} from '@stint/core';
import {
  HOME_SETTINGS_COLUMNS,
  INVOICE_COLUMNS,
  ISSUED_PERIOD_COLUMNS,
  type IssuedPeriodRow,
  PROJECT_NAME_COLUMNS,
  type ProjectNameRow,
  SCHEDULED_CLIENT_COLUMNS,
  type ScheduledClientRow,
  type InvoiceRow as StoredInvoiceRow,
  SUB_CLIENT_RATE_COLUMNS,
  type SubClientRateRow,
  toHomeSettings,
  toInvoicePeriod,
  toIssuedPeriod,
  toScheduledClient,
  toUninvoicedEntry,
  UNINVOICED_ENTRY_COLUMNS,
  type UninvoicedEntryRow,
} from '@/lib/rows';
import { selectAll } from '@/lib/select-all';

export type DueRows = Awaited<ReturnType<typeof loadDueRows>>;

/**
 * The rows the inbox's `due` and `overdue` items are built from. Every read
 * names its account, so the service client, which bypasses RLS, reads only
 * that account's.
 */
export async function loadDueRows(
  db: SupabaseClient,
  userId: string,
  now: Date,
) {
  const [
    settings,
    unbilled,
    invoices,
    issuedPeriods,
    activeClients,
    projects,
    subClients,
    uninvoiced,
  ] = await Promise.all([
    db
      .from('user_settings')
      .select(HOME_SETTINGS_COLUMNS)
      .eq('user_id', userId)
      .maybeSingle(),

    /* `p_now`: a running entry is measured at the same instant the windows
       are cut at. */
    db.rpc('unbilled_by_client', {
      p_user_id: userId,
      p_now: now.toISOString(),
    }),

    db
      .from('invoices')
      .select(INVOICE_COLUMNS)
      .eq('user_id', userId)
      .in('status', ['sent', 'draft']),

    /* The periods already sent, for work dated inside one that no invoice
       holds. */
    db
      .from('invoices')
      .select(ISSUED_PERIOD_COLUMNS)
      .eq('user_id', userId)
      .in('status', ['sent', 'paid']),

    /* For clients ready to invoice: each one's schedule. */
    db
      .from('clients')
      .select(SCHEDULED_CLIENT_COLUMNS)
      .eq('user_id', userId)
      .is('archived_at', null),

    /* Fetched flat rather than as an embedded join: the route tests run the
       real handler against real Postgres through a supabase-shaped shim,
       which passes `select()` straight into SQL and has no PostgREST
       embedding to expand. */
    db.from('projects').select(PROJECT_NAME_COLUMNS).eq('user_id', userId),

    // Each sub-client's rate and name, which its work bills at and under.
    db
      .from('sub_clients')
      .select(SUB_CLIENT_RATE_COLUMNS)
      .eq('user_id', userId),

    /* Every uninvoiced, stopped entry, whatever its length. */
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
  for (const r of [
    settings,
    unbilled,
    invoices,
    issuedPeriods,
    activeClients,
    projects,
    subClients,
  ])
    if (r.error) throw r.error;

  return {
    settings: toHomeSettings(settings.data),
    unbilled: (unbilled.data ?? []) as UnbilledRow[],
    invoices: (invoices.data ?? []) as StoredInvoiceRow[],
    issuedPeriods: (issuedPeriods.data ?? []) as IssuedPeriodRow[],
    activeClients: (activeClients.data ?? []) as ScheduledClientRow[],
    projects: (projects.data ?? []) as ProjectNameRow[],
    subClients: (subClients.data ?? []) as SubClientRateRow[],
    uninvoiced,
  };
}

/** The inbox's `overdue` and `due` items. Overdue is read in `tz`; due in
 *  the billing zone, as its invoice will be, so no entry is both due and
 *  late. */
export function buildDue(
  rows: DueRows,
  invoiceRows: InvoiceRow[],
  tz: string,
  now: Date,
) {
  const { settings } = rows;
  const { currency } = settings;
  const billTz = billingZone(settings, tz);
  const projectOf = new Map(rows.projects.map((p) => [p.id, p]));
  const subClientOf = new Map(rows.subClients.map((s) => [s.id, s]));
  return {
    overdueInvoices: buildOverdueInvoices(
      invoiceRows,
      clientNamesFrom(rows.unbilled),
      currency,
      localDateKey(now, tz),
      // The cutoff, not today: an invoice is listed once it is this far
      // past due.
      localDateKey(startOfLocalDayOffset(now, tz, OVERDUE_GRACE_DAYS), tz),
    ),
    unbilledDue: unbilledDue(
      {
        clients: rows.activeClients.map((c) => toScheduledClient(c, currency)),
        entries: rows.uninvoiced.map((r) =>
          toUninvoicedEntry(r, projectOf, subClientOf),
        ),
        invoices: [
          ...rows.invoices.map(toInvoicePeriod),
          ...rows.issuedPeriods.map(toIssuedPeriod),
        ],
        defaultRate: settings.defaultHourlyRate,
      },
      localDateKey(now, billTz),
      billTz,
    ),
  };
}
