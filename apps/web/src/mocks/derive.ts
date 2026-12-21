import {
  billingZone,
  addDays,
  billableExpenses,
  billingWindow,
  buildAwaitingPayment,
  buildCollected,
  buildEarnedPace,
  buildLineItems,
  buildSchedules,
  buildMonthByClient,
  buildOpenInvoiceCount,
  buildOverdueInvoices,
  buildOverlaps,
  buildStaleDrafts,
  buildStrangeDurations,
  buildUnbilled,
  buildUnprojected,
  earlierWork,
  earlierWorkFrom,
  heldWork,
  lateEntries,
  unbilledDue,
  buildWeek,
  dayByClient,
  type ClientRevenueRow,
  clientNamesFrom,
  COLLECTED_MONTHS,
  type DayRow,
  daysSincePaid,
  entrySeconds,
  isBillableEntry,
  type GroupingMode,
  localDateKey,
  localMonthKeys,
  type ManualLine,
  OVERDUE_GRACE_DAYS,
  projectNamesFrom,
  resolveRate,
  revenueByDay,
  STALE_DRAFT_DAYS,
  startOfLocalDay,
  startOfLocalDayOffset,
  startOfLocalMonth,
  startOfLocalMonthsBack,
  startOfLocalWeek,
  startOfNextLocalMonth,
  type UnbilledRow,
  type SummaryText,
  splitByLocalDay,
} from '@stint/core';
import type { Expense, TimeEntry } from '@/lib/client/api';
import { billable, type Db, mockDraftRefusals } from './fixtures';
import { ZONE } from './time.mts';

/**
 * What the routes compute, computed from the fake account. The SQL rollups
 * become the few reductions below; everything after them is the same
 * `@stint/core` builder the route calls, so Home, the dock, the calendar and
 * the timer can never disagree with each other.
 */

const stopped = (e: TimeEntry) => e.endedAt !== null;
const at = (iso: string) => new Date(iso).getTime();

/** `entries`, unbilled, with every billed entry: what `loadBilledSpans`
    reads beside them, minus a window that changes no overlap. */
function overlapSpans(db: Db, entries: TimeEntry[]) {
  const number = new Map(db.invoices.map((i) => [i.id, i.invoiceNumber]));
  const span = (e: TimeEntry, invoice: string | null) => ({
    id: e.id,
    task_name: e.taskName,
    started_at: e.startedAt,
    ended_at: e.endedAt as string,
    is_billable: e.isBillable,
    invoice_number: invoice,
  });
  return [
    ...entries.map((e) => span(e, null)),
    ...db.entries
      .filter((e) => e.invoiceId !== null && stopped(e))
      .map((e) => span(e, number.get(e.invoiceId as string) as string)),
  ];
}

/** A stopped entry's length, or a running one's so far: `entry_seconds`. */
const secondsOf = (db: Db, e: TimeEntry) =>
  e.durationSeconds ?? entrySeconds(e.startedAt, db.now);

/** Who every project's work is for, as the routes read it for
 *  `dayByClient`: its sub-client, else its client (`toClientOf`). */
function clientMap(db: Db) {
  return new Map(
    db.projects.map((p) => [p.id, p.subClientId ?? p.clientId ?? null]),
  );
}

/** The project's sub-client, when it sits under one. */
function subClientOf(db: Db, projectId: string | null) {
  const p = db.projects.find((x) => x.id === projectId);
  return db.clients
    .find((c) => c.id === p?.clientId)
    ?.subClients?.find((s) => s.id === p?.subClientId);
}

function clientOf(db: Db, projectId: string | null) {
  const p = db.projects.find((x) => x.id === projectId);
  return p?.clientId ?? null;
}

function rateOf(db: Db, e: TimeEntry) {
  const p = db.projects.find((x) => x.id === e.projectId);
  const c = db.clients.find((x) => x.id === p?.clientId);
  return resolveRate({
    entryRateOverride: e.rateOverride,
    projectRate: p?.hourlyRate,
    subClientRate: subClientOf(db, e.projectId)?.hourlyRate,
    clientRate: c?.hourlyRate,
    userDefaultRate: db.settings.defaultHourlyRate,
  });
}

/**
 * `round(sum(hours) * rate, 2)` per rate, where each entry's hours are its
 * printed two decimals, as the SQL rollups and `buildLineItems` do.
 */
function earned(db: Db, entries: TimeEntry[]) {
  const byRate = new Map<
    number | null,
    { seconds: number; hundredths: number }
  >();
  for (const e of entries) {
    const rate = rateOf(db, e);
    const seconds = secondsOf(db, e);
    const acc = byRate.get(rate) ?? { seconds: 0, hundredths: 0 };
    byRate.set(rate, {
      seconds: acc.seconds + seconds,
      hundredths: acc.hundredths + Math.round(seconds / 36),
    });
  }
  let amount: number | null = null;
  for (const [rate, { hundredths }] of byRate)
    if (rate !== null)
      amount =
        (amount ?? 0) +
        Math.round((hundredths * Math.round(rate * 100)) / 100) / 100;
  return {
    seconds: [...byRate.values()].reduce((a, b) => a + b.seconds, 0),
    amount,
    unrated: entries.filter((e) => rateOf(db, e) === null).length,
  };
}

function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return groups;
}

const unbilled = (db: Db) =>
  db.entries.filter(
    (e) => e.invoiceId === null && !e.invoicedElsewhere && e.isBillable,
  );

/** `unbilled_by_client`. */
function unbilledRows(db: Db): UnbilledRow[] {
  return [...groupBy(unbilled(db), (e) => clientOf(db, e.projectId) ?? '')]
    .map(([clientId, entries]) => {
      const c = db.clients.find((x) => x.id === clientId);
      const e = earned(db, entries);
      return {
        client_id: c?.id ?? null,
        client_name: c?.name ?? null,
        currency: c?.currency ?? db.settings.currency,
        seconds: e.seconds,
        amount: e.amount ?? 0,
        unrated_count: e.unrated,
        oldest_at: entries.map((x) => x.startedAt).sort()[0] as string,
      };
    })
    .filter((r) => r.seconds > 0)
    .sort((a, b) => b.amount - a.amount);
}

/** Billable work in a window, running included, less anything on a void
 *  invoice. */
function earnedIn(db: Db, from: Date, to: Date) {
  return db.entries.filter(
    (e) =>
      e.isBillable &&
      at(e.startedAt) >= from.getTime() &&
      at(e.startedAt) < to.getTime() &&
      db.invoices.find((i) => i.id === e.invoiceId)?.status !== 'void',
  );
}

/** `revenue_by_day`. */
function dayRows(db: Db, from: Date, to: Date, tz: string): DayRow[] {
  return [
    ...groupBy(earnedIn(db, from, to), (e) =>
      localDateKey(new Date(e.startedAt), tz),
    ),
  ].map(([day, entries]) => {
    const { seconds, amount } = earned(db, entries);
    return { day, seconds, amount };
  });
}

/** `revenue_by_client`: keyed by the sub-client where the work has one. */
function clientRows(db: Db, from: Date, to: Date): ClientRevenueRow[] {
  const forOf = clientMap(db);
  return [
    ...groupBy(
      earnedIn(db, from, to),
      (e) => forOf.get(e.projectId ?? '') ?? '',
    ),
  ].map(([clientId, entries]) => ({
    client_id: clientId || null,
    client_name:
      (
        subClientOf(db, entries[0]?.projectId ?? null) ??
        db.clients.find((c) => c.id === clientId)
      )?.name ?? null,
    seconds: earned(db, entries).seconds,
    invoiced:
      earned(
        db,
        entries.filter((e) => e.invoiceId),
      ).amount ?? 0,
    unbilled:
      earned(
        db,
        entries.filter((e) => !e.invoiceId),
      ).amount ?? 0,
  }));
}

export function summary(db: Db, tz: string) {
  const { now } = db;
  const dayStart = startOfLocalDay(now, tz).getTime();
  const weekStart = startOfLocalWeek(now, tz, db.settings.weekStartsOn);
  const running = db.entries.find((e) => !stopped(e)) ?? null;

  let todaySeconds = 0;
  let weekSeconds = 0;
  for (const e of db.entries) {
    if (!stopped(e) || at(e.startedAt) < weekStart.getTime()) continue;
    weekSeconds += e.durationSeconds ?? 0;
    if (at(e.startedAt) >= dayStart) todaySeconds += e.durationSeconds ?? 0;
  }
  const live = running ? entrySeconds(running.startedAt, now) : 0;
  if (running) {
    weekSeconds += live;
    if (at(running.startedAt) >= dayStart) todaySeconds += live;
  }
  return {
    running,
    todaySeconds,
    weekSeconds,
    serverTime: now.toISOString(),
  };
}

export function unbilledSummary(db: Db) {
  return buildUnbilled(unbilledRows(db), db.settings.currency, db.now);
}

/** `GET /stats`, following `src/app/api/v1/stats/route.ts` step for step. */
export function stats(db: Db, tz: string) {
  const { now, settings } = db;
  const currency = settings.currency;
  const monthStart = startOfLocalMonth(now, tz);
  const monthEnd = startOfNextLocalMonth(now, tz);
  const todayKey = localDateKey(now, tz);

  const byDay = revenueByDay(dayRows(db, monthStart, monthEnd, tz));
  const weekStartKey = localDateKey(
    startOfLocalWeek(now, tz, settings.weekStartsOn),
    tz,
  );
  const week = buildWeek(
    dayRows(
      db,
      startOfLocalDayOffset(now, tz, 6),
      startOfLocalDayOffset(now, tz, -7),
      tz,
    ),
    Array.from({ length: 7 }, (_, i) => addDays(weekStartKey, i)),
    dayByClient(db.entries, clientMap(db), {
      from: startOfLocalDayOffset(now, tz, 6).toISOString(),
      tz,
      now,
    }),
  );

  const rows = unbilledRows(db);
  const clientNames = clientNamesFrom(rows);
  const open = db.invoices
    .filter((i) => i.status === 'sent' || i.status === 'draft')
    .map((i) => ({
      id: i.id,
      invoice_number: i.invoiceNumber,
      client_id: i.clientId,
      status: i.status,
      due_date: i.dueDate,
      total: i.total,
      currency: i.currency,
      period_end: i.periodEnd,
      refuses: mockDraftRefusals(i),
      entry_count: i.status === 'draft' ? draftEntryCount(db, i) : undefined,
    }));

  const candidates = db.entries
    .filter((e) => e.invoiceId === null && stopped(e))
    .sort((a, b) => at(a.startedAt) - at(b.startedAt));
  const span = (e: TimeEntry) => ({
    id: e.id,
    task_name: e.taskName,
    started_at: e.startedAt,
    duration_seconds: e.durationSeconds,
  });
  const unprojected = candidates
    .filter((e) => e.projectId === null && e.isBillable)
    .map(span);

  const collectedStart = startOfLocalMonthsBack(now, tz, COLLECTED_MONTHS - 1);
  const paid = db.invoices.filter(
    (i) => i.status === 'paid' && i.paidAt && i.currency === currency,
  );
  const lastPaid = paid
    .map((i) => i.paidAt as string)
    .sort()
    .at(-1);

  return {
    currency,
    hasEntries: db.entries.length > 0,
    unbilled: buildUnbilled(rows, currency, now),
    earnedToday: byDay.get(todayKey) ?? 0,
    week,
    month: {
      ...buildEarnedPace({ byDay, now, tz }),
      byClient: buildMonthByClient(clientRows(db, monthStart, monthEnd)),
    },
    awaitingPayment: buildAwaitingPayment(open),
    openInvoiceCount: buildOpenInvoiceCount(open),
    collected: buildCollected(
      paid
        .filter(
          (i) =>
            at(i.paidAt as string) >= collectedStart.getTime() &&
            at(i.paidAt as string) < monthEnd.getTime(),
        )
        .map((i) => ({
          month: localDateKey(new Date(i.paidAt as string), tz).slice(0, 7),
          currency: i.currency,
          amount: i.total,
        })),
      localMonthKeys(now, tz, COLLECTED_MONTHS),
      lastPaid ? daysSincePaid(lastPaid, now, tz) : null,
      currency,
    ),
    attention: {
      noDefaultRate: settings.defaultHourlyRate == null,
      paymentTermsToCheck: db.legacyPaymentTerms,
      overdueInvoices: buildOverdueInvoices(
        open,
        clientNames,
        currency,
        todayKey,
        localDateKey(startOfLocalDayOffset(now, tz, OVERDUE_GRACE_DAYS), tz),
      ),
      staleDrafts: buildStaleDrafts(
        open,
        clientNames,
        currency,
        todayKey,
        localDateKey(startOfLocalDayOffset(now, tz, STALE_DRAFT_DAYS), tz),
      ),
      lateEntries: lateEntries(
        candidates.map((e) => ({
          id: e.id,
          taskName: e.taskName,
          startedAt: e.startedAt,
          durationSeconds: e.durationSeconds ?? 0,
          isBillable: e.isBillable,
          clientId:
            db.projects.find((p) => p.id === e.projectId)?.clientId ?? null,
        })),
        db.invoices
          .filter((i) => i.status === 'sent' || i.status === 'paid')
          .map((i) => ({
            id: i.id,
            invoiceNumber: i.invoiceNumber,
            clientId: i.clientId,
            periodStart: i.periodStart,
            periodEnd: i.periodEnd,
          })),
        tz,
      ).map((e) => ({ ...e, clientName: clientNames.get(e.clientId) ?? null })),
      unbilledDue: unbilledDue(
        {
          clients: db.clients
            .filter((c) => !c.archivedAt)
            .map((c) => ({
              id: c.id,
              name: c.name,
              schedule: c.billingSchedule ?? null,
              rate: c.hourlyRate,
              currency: c.currency ?? currency,
            })),
          entries: candidates
            .filter((e) => !e.invoicedElsewhere)
            .map((e) => {
              const p = db.projects.find((x) => x.id === e.projectId);
              return {
                id: e.id,
                startedAt: e.startedAt,
                durationSeconds: e.durationSeconds ?? 0,
                isBillable: e.isBillable,
                clientId: p?.clientId ?? null,
                projectId: p?.id ?? null,
                projectName: p?.name ?? null,
                taskName: e.taskName,
                rateOverride: e.rateOverride,
                projectRate: p?.hourlyRate,
                subClientName: subClientOf(db, e.projectId)?.name ?? null,
                subClientRate: subClientOf(db, e.projectId)?.hourlyRate,
              };
            }),
          invoices: db.invoices.filter((i) => i.status !== 'void'),
          defaultRate: settings.defaultHourlyRate,
        },
        localDateKey(now, billingZone(db.settings, tz)),
        billingZone(db.settings, tz),
      ),
      unprojected: buildUnprojected(unprojected),
      strangeDurations: buildStrangeDurations(
        candidates
          .filter((e) => !e.durationOk)
          .map((e) => ({ ...span(e), project_id: e.projectId })),
        settings.minEntrySeconds,
        settings.maxEntryHours,
        projectNamesFrom(
          db.projects.map((p) => ({
            id: p.id,
            name: p.name,
            client_id: p.clientId,
          })),
          clientNames,
        ),
        new Set(unprojected.map((r) => r.id)),
      ),
      overlaps: buildOverlaps(overlapSpans(db, candidates)),
    },
  };
}

/** `GET /calendar`: entries on each local day they touch. */
export function calendar(db: Db, q: { from: string; to: string; tz: string }) {
  const inRange = db.entries
    .filter(
      (e) =>
        at(e.startedAt) < at(q.to) &&
        (e.endedAt === null || at(e.endedAt) > at(q.from)),
    )
    .sort((a, b) => at(a.startedAt) - at(b.startedAt));
  const pieces = (e: TimeEntry) =>
    splitByLocalDay(new Date(e.startedAt), new Date(e.endedAt ?? db.now), q.tz);

  const days = new Map<
    string,
    { date: string; totalSeconds: number; entries: TimeEntry[] }
  >();
  for (const e of inRange) {
    for (const { date, seconds } of pieces(e)) {
      const day = days.get(date) ?? { date, totalSeconds: 0, entries: [] };
      day.entries.push(e);
      if (stopped(e)) day.totalSeconds += seconds;
      days.set(date, day);
    }
  }
  return [...days.values()];
}

/** `recent_task_names`: one row per name, the project's names first. */
export function taskNames(db: Db, projectId: string | null, limit: number) {
  const latest = new Map<string, TimeEntry>();
  const newestFirst = [...db.entries].sort(
    (a, b) => at(b.startedAt) - at(a.startedAt),
  );
  for (const e of newestFirst) {
    const key = e.taskName.toLowerCase();
    const seen = latest.get(key);
    if (!e.taskName) continue;
    if (
      !seen ||
      (projectId && e.projectId === projectId && seen.projectId !== projectId)
    )
      latest.set(key, e);
  }
  /* `coalesce(project_id = p_project_id, false)`: with no project asked for,
     nothing is preferred. A bare `===` would rank every null-project name
     first, since null equals null. */
  const preferred = (e: TimeEntry) =>
    projectId !== null && e.projectId === projectId;
  return [...latest.values()]
    .sort(
      (a, b) =>
        Number(preferred(b)) - Number(preferred(a)) ||
        at(b.startedAt) - at(a.startedAt),
    )
    .slice(0, limit)
    .map((e) => ({
      taskName: e.taskName,
      projectId: e.projectId,
      lastUsedAt: e.startedAt,
    }));
}

/** Project count and what is owed, for the clients list. */
export function withScale(db: Db) {
  const owed = new Map(unbilledRows(db).map((r) => [r.client_id, r.amount]));
  return (c: Db['clients'][number]) => ({
    ...c,
    projectCount: db.projects.filter(
      (p) => p.clientId === c.id && p.archivedAt === null,
    ).length,
    unbilledAmount: Number(owed.get(c.id) ?? 0),
  });
}

export interface PreviewRequest {
  clientId: string;
  periodStart: string;
  periodEnd: string;
  groupingMode?: GroupingMode;
  summaryText?: string;
  summaryTexts?: SummaryText[];
  tz?: string;
  manualLines?: ManualLine[];
  excludedExpenseIds?: string[];
  /** The draft computed; absent for one not yet generated. */
  draftId?: string;
}

/** An expense as the API returns it: its invoice's number and status are
    read now, so sending or voiding the invoice is never out of date here. */
export function expenseView(db: Db, e: Expense): Expense {
  const invoice = db.invoices.find((i) => i.id === e.invoiceId);
  return {
    ...e,
    invoiceNumber: invoice?.invoiceNumber ?? null,
    invoiceStatus: invoice?.status ?? null,
    draftId: holder(db, e),
  };
}

/** The open draft holding each one-off: the fake keeps no `draft_id`, so it
    gives each to the draft the backfill would (`backfill_draft_work.sql`),
    the earliest-ending one that covers its date and didn't leave it off. */
function holder(db: Db, e: Expense) {
  if (e.recurring || e.invoiceId) return null;
  const drafts = db.invoices
    .filter(
      (i) =>
        i.clientId === e.clientId &&
        i.status === 'draft' &&
        i.periodEnd >= e.spentOn! &&
        !(i.excludedExpenseIds ?? []).includes(e.id),
    )
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  return drafts[0]?.id ?? null;
}

/** The open draft holding an entry, by the same rule: the first whose
    period, read in `tz`, it started in. */
function entryHolder(db: Db, e: TimeEntry, clientId: string, tz: string) {
  return (
    db.invoices.find(
      (i) =>
        i.clientId === clientId &&
        i.status === 'draft' &&
        isBillableEntry(e, billingWindow(i.periodStart, i.periodEnd, tz)),
    )?.id ?? null
  );
}

/** `loadBillableExpenses` for a build: what no other draft holds. */
function draftExpenses(db: Db, body: PreviewRequest) {
  return billableExpenses(
    db.expenses
      .filter((e) => e.clientId === body.clientId)
      .map((e) => ({ ...e, draftId: holder(db, e) })),
    {
      id: body.draftId,
      periodEnd: body.periodEnd,
      excludedExpenseIds: body.excludedExpenseIds ?? [],
    },
    false,
  );
}

/** The preview's `earlierWork`, by the route's rule. */
function previewEarlierWork(db: Db, body: PreviewRequest, tz: string) {
  const others = db.invoices.filter(
    (i) =>
      i.clientId === body.clientId &&
      i.status !== 'void' &&
      i.id !== body.draftId,
  );
  const from = earlierWorkFrom(body.periodStart, others);
  if (!from) return null;
  const window = billingWindow(from, addDays(body.periodStart, -1), tz);
  return earlierWork(
    db.entries.filter((e) => {
      if (
        clientOf(db, e.projectId) !== body.clientId ||
        !e.isBillable ||
        !isBillableEntry(e, window)
      )
        return false;
      const holder = entryHolder(db, e, body.clientId, tz);
      return holder === null || holder === body.draftId;
    }),
    tz,
  );
}

/** The preview's `heldWork`, by the route's rule. */
function previewHeldWork(db: Db, body: PreviewRequest, tz: string) {
  const window = billingWindow(body.periodStart, body.periodEnd, tz);
  return heldWork(
    db.entries
      .filter(
        (e) =>
          clientOf(db, e.projectId) === body.clientId &&
          e.isBillable &&
          isBillableEntry(e, window),
      )
      .map((e) => ({ draftId: entryHolder(db, e, body.clientId, tz) })),
    db.invoices.filter((i) => i.status === 'draft'),
    body.draftId,
  );
}

/** `POST /invoices/preview`: the client's work in the period that no other
    draft holds. */
export function invoicePreview(db: Db, body: PreviewRequest, tz: string) {
  const client = db.clients.find((c) => c.id === body.clientId);
  if (!client) return undefined;
  const window = billingWindow(body.periodStart, body.periodEnd, tz);
  const entries = db.entries
    .filter(
      (e) =>
        clientOf(db, e.projectId) === client.id &&
        isBillableEntry(e, window) &&
        [null, body.draftId].includes(entryHolder(db, e, client.id, tz)),
    )
    // `loadBillableEntries` reads them oldest first, which orders a line's entries.
    .sort((a, b) => at(a.startedAt) - at(b.startedAt));
  const groupingMode = body.groupingMode ?? 'entry';
  // With each entry's sub-client, as `loadBillableEntries` reads it.
  const rated = billable(
    entries,
    db.projects,
    db.clients,
    db.settings.defaultHourlyRate,
  ).map((e) => ({
    ...e,
    subClientName: subClientOf(db, e.projectId)?.name ?? null,
    subClientRate: subClientOf(db, e.projectId)?.hourlyRate ?? null,
    clientName: client.name,
  }));
  const toBill = entries.filter((e) => e.isBillable);
  const overlapping = new Set(
    buildOverlaps(overlapSpans(db, toBill)).flatMap((o) => [
      o.entryId,
      o.otherEntryId,
    ]),
  );
  return {
    clientId: client.id,
    clientName: client.name,
    periodStart: body.periodStart,
    periodEnd: body.periodEnd,
    groupingMode,
    currency: client.currency ?? db.settings.currency,
    ...buildLineItems(rated, {
      groupingMode,
      summaryText: body.summaryText?.trim() ?? '',
      summaryTexts: body.summaryTexts,
      taxRate: client.taxRate ?? 0,
      tz,
      manualLines: body.manualLines,
      expenses: draftExpenses(db, body),
    }),
    overlappingEntryIds: toBill
      .map((e) => e.id)
      .filter((id) => overlapping.has(id)),
    earlierWork: previewEarlierWork(db, body, tz),
    heldWork: previewHeldWork(db, body, tz),
    schedules: buildSchedules(rated, {
      tz,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
    }),
  };
}

/** The entries Mark sent locks: a story sets them, else the period's. */
export const draftEntryCount = (db: Db, invoice: Db['invoices'][number]) =>
  invoice.entryCount ??
  invoicePreview(
    db,
    {
      clientId: invoice.clientId,
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      groupingMode: invoice.groupingMode,
      draftId: invoice.id,
    },
    ZONE,
  )?.entryCount ??
  0;
