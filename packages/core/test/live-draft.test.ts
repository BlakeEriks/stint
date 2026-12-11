import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GroupingMode } from '../src/invoice.ts';
import {
  draftDates,
  lateEntries,
  newWork,
  unbilledDue,
} from '../src/live-draft.ts';

const built = (id: string, durationSeconds: number, isBillable = true) => ({
  id,
  taskName: id,
  projectId: 'p',
  projectName: 'P',
  startedAt: '2026-09-10T15:00:00Z',
  durationSeconds,
  isBillable,
  rateOverride: null,
  projectRate: 150,
  clientRate: null,
  userDefaultRate: null,
});
const spent = (id: string, amount: number, recurring = false) => ({
  id,
  spentOn: '2026-09-12',
  description: id,
  amount,
  recurring,
});

/* Each row: what the draft holds, what a build of its period takes, the tax
   rate, and the new work it offers, priced on its own at $150/h. */
test('new work is what a build takes that the draft does not hold', () => {
  for (const [what, held, build, taxRate, want] of [
    [
      'nothing new',
      { entryIds: ['a'], expenseIds: [] },
      { entries: [built('a', 3600)], expenses: [] },
      0,
      null,
    ],
    [
      'two entries and an expense',
      { entryIds: ['a'], expenseIds: [] },
      {
        entries: [built('a', 3600), built('b', 5400), built('c', 3600)],
        expenses: [spent('x', 40)],
      },
      0,
      { entries: 2, expenses: 1, hours: 2.5, amount: 415 },
    ],
    [
      'a held entry moved out of the period leaves the amount alone',
      { entryIds: ['a', 'moved'], expenseIds: [] },
      { entries: [built('a', 3600), built('b', 3600)], expenses: [] },
      0,
      { entries: 1, expenses: 0, hours: 1, amount: 150 },
    ],
    [
      'taxed as the draft is, the expense not',
      { entryIds: [], expenseIds: [] },
      { entries: [built('b', 3600)], expenses: [spent('x', 40)] },
      10,
      { entries: 1, expenses: 1, hours: 1, amount: 205 },
    ],
    [
      'a non-billable entry, or a recurring expense, is not new work',
      { entryIds: [], expenseIds: [] },
      {
        entries: [built('n', 3600, false)],
        expenses: [spent('monthly', 20, true)],
      },
      0,
      null,
    ],
  ] as const) {
    assert.deepEqual(
      newWork(held, build, { taxRate, tz: 'America/Chicago' }),
      want,
      what,
    );
  }
});

const invoices = [
  {
    id: 'i1',
    invoiceNumber: 'INV-0041',
    clientId: 'c1',
    periodStart: '2026-09-16',
    periodEnd: '2026-09-30',
  },
];
const entry = (over: Partial<Parameters<typeof lateEntries>[0][number]>) => ({
  id: 'e1',
  taskName: 'Fix',
  startedAt: '2026-09-20T15:00:00Z',
  durationSeconds: 9000,
  isBillable: true,
  clientId: 'c1',
  ...over,
});

test('unbilled billable work dated in a sent period is late', () => {
  assert.deepEqual(lateEntries([entry({})], invoices, 'America/Chicago'), [
    {
      entryId: 'e1',
      taskName: 'Fix',
      startedAt: '2026-09-20T15:00:00Z',
      hours: 2.5,
      clientId: 'c1',
      invoiceId: 'i1',
      invoiceNumber: 'INV-0041',
      periodStart: '2026-09-16',
      periodEnd: '2026-09-30',
    },
  ]);
});

test('work outside the period, for another client, or not billable is not late', () => {
  const tz = 'America/Chicago';
  assert.deepEqual(
    lateEntries([entry({ isBillable: false })], invoices, tz),
    [],
  );
  assert.deepEqual(lateEntries([entry({ clientId: 'c2' })], invoices, tz), []);
  assert.deepEqual(lateEntries([entry({ clientId: null })], invoices, tz), []);
  // 02:00 UTC on Oct 1 is still Sep 30 in Chicago: late.
  assert.equal(
    lateEntries([entry({ startedAt: '2026-10-01T02:00:00Z' })], invoices, tz)
      .length,
    1,
  );
  assert.deepEqual(
    lateEntries([entry({ startedAt: '2026-10-01T12:00:00Z' })], invoices, tz),
    [],
  );
});

test("work is late by the sent invoice's own zone, not the reader's", () => {
  // 02:00 UTC on Oct 1 is Sep 30 in Chicago, where the invoice was sent.
  const sent = [{ ...invoices[0]!, tz: 'America/Chicago' }];
  const late = entry({ startedAt: '2026-10-01T02:00:00Z' });
  assert.equal(lateEntries([late], sent, 'Europe/Lisbon').length, 1);
});

test('late work is listed oldest first', () => {
  const rows = lateEntries(
    [
      entry({ id: 'b', startedAt: '2026-09-25T15:00:00Z' }),
      entry({ id: 'a', startedAt: '2026-09-17T15:00:00Z' }),
    ],
    invoices,
    'UTC',
  );
  assert.deepEqual(
    rows.map((r) => r.entryId),
    ['a', 'b'],
  );
});

test('draftDates: due on the typed date, else after the terms, else the default', () => {
  const at = (dueDate: string | null, paymentTerms: string | null) =>
    draftDates({
      issueDate: '2026-09-17',
      dueDate,
      paymentTerms,
      defaultTermsDays: 30,
      printed: null,
    }).dueDate;
  assert.equal(at('2026-10-01', 'Net 15'), '2026-10-01');
  assert.equal(at(null, 'Net 15'), '2026-10-02');
  assert.equal(at(null, null), '2026-10-17');
});

test('draftDates: sending keeps the dates its last PDF printed', () => {
  const dates = (printed: { issueDate?: string; dueDate?: string | null }) =>
    draftDates({
      issueDate: '2026-09-17',
      dueDate: null,
      paymentTerms: 'Net 30',
      defaultTermsDays: 30,
      printed,
    }).sent;
  assert.deepEqual(dates({}), {
    issueDate: '2026-09-17',
    dueDate: '2026-10-17',
  });
  assert.deepEqual(dates({ issueDate: '2026-09-10', dueDate: '2026-10-10' }), {
    issueDate: '2026-09-10',
    dueDate: '2026-10-10',
  });
  assert.deepEqual(dates({ issueDate: '2026-09-10', dueDate: null }), {
    issueDate: '2026-09-10',
    dueDate: '2026-10-17',
  });
});

/* unbilledDue(): on Oct 3 unless a row says otherwise, Northwind (c1) bills
   monthly at $100/h and Acme (c2) has no schedule. Each row reads
   "client from..to amount". */
const work = (startedAt: string, clientId = 'c1', hours = 1) =>
  entry({ startedAt, clientId, durationSeconds: hours * 3600 });
const inv = (
  periodStart: string,
  periodEnd: string,
  clientId = 'c1',
  status = 'sent',
) => ({
  clientId,
  periodStart,
  periodEnd,
  status,
  sequenceNo: 0,
  groupingMode: 'summary' as GroupingMode,
});
const draft = (periodStart: string, periodEnd: string) =>
  inv(periodStart, periodEnd, 'c1', 'draft');
const NW_SEP = 'Northwind 2026-09-01..2026-09-30 100';
const IN_SEP = '2026-09-20T15:00:00Z';

const DUE: {
  name: string;
  entries: ReturnType<typeof entry>[];
  invoices?: ReturnType<typeof inv>[];
  today?: string;
  due: string[];
}[] = [
  {
    name: 'the most recent ended period, its work added up',
    entries: [work(IN_SEP, 'c1', 2), work('2026-09-21T15:00:00Z')],
    due: ['Northwind 2026-09-01..2026-09-30 300'],
  },
  {
    name: 'not an earlier period, nor the open one',
    entries: [work('2026-08-20T15:00:00Z'), work('2026-10-01T15:00:00Z')],
    due: [],
  },
  {
    name: 'gone once the next period ends',
    entries: [work(IN_SEP)],
    today: '2026-11-03',
    due: [],
  },
  { name: 'a client with no schedule', entries: [work(IN_SEP, 'c2')], due: [] },
  {
    name: 'non-billable work, and work of no client',
    entries: [
      entry({ startedAt: IN_SEP, isBillable: false }),
      entry({ startedAt: IN_SEP, clientId: null }),
    ],
    due: [],
  },
  {
    name: "dated in the user's zone: 03:00 UTC Oct 1 is Sep 30",
    entries: [work('2026-10-01T03:00:00Z')],
    due: [NW_SEP],
  },
  {
    name: 'an invoice over the whole period',
    entries: [work(IN_SEP)],
    invoices: [inv('2026-09-01', '2026-09-30')],
    due: [],
  },
  {
    name: "inside another client's invoice",
    entries: [work(IN_SEP)],
    invoices: [inv('2026-09-01', '2026-09-30', 'c2')],
    due: [NW_SEP],
  },
  {
    name: 'a sent invoice over part of the period, the work beside it',
    entries: [work(IN_SEP)],
    invoices: [inv('2026-09-01', '2026-09-15')],
    due: [],
  },
  {
    name: 'a draft over the whole period',
    entries: [work(IN_SEP)],
    invoices: [draft('2026-08-25', '2026-10-05')],
    due: [],
  },
  {
    name: 'a draft over part of the period, the work beside it',
    entries: [work(IN_SEP)],
    invoices: [draft('2026-09-01', '2026-09-15')],
    due: [NW_SEP],
  },
  {
    name: "a sent invoice sharing only the period's last day",
    entries: [work(IN_SEP)],
    invoices: [inv('2026-09-30', '2026-10-15')],
    due: [],
  },
  {
    name: "a sent invoice sharing only the period's first day",
    entries: [work(IN_SEP)],
    invoices: [inv('2026-08-15', '2026-09-01')],
    due: [],
  },
  {
    name: "a draft sharing only the period's last day",
    entries: [work(IN_SEP)],
    invoices: [draft('2026-09-30', '2026-10-15')],
    due: [NW_SEP],
  },
  {
    name: 'an invoice ending the day before the period',
    entries: [work(IN_SEP)],
    invoices: [inv('2026-08-01', '2026-08-31')],
    due: [NW_SEP],
  },
  {
    name: 'an invoice starting the day after the period',
    entries: [work(IN_SEP)],
    invoices: [inv('2026-10-01', '2026-10-15')],
    due: [NW_SEP],
  },
  {
    name: "a draft sharing only the period's first day",
    entries: [work(IN_SEP)],
    invoices: [draft('2026-08-15', '2026-09-01')],
    due: [NW_SEP],
  },
];

test('ready to invoice: the most recent ended period no invoice covers', () => {
  for (const row of DUE) {
    const rows = unbilledDue(
      {
        clients: [
          {
            id: 'c1',
            name: 'Northwind',
            schedule: { period: 'monthly' },
            rate: 100,
            currency: 'USD',
          },
          { id: 'c2', name: 'Acme', schedule: null, currency: 'USD' },
        ],
        entries: row.entries,
        invoices: row.invoices ?? [],
      },
      row.today ?? '2026-10-03',
      'America/Chicago',
    );
    assert.deepEqual(
      rows.map(
        (r) => `${r.clientName} ${r.periodStart}..${r.periodEnd} ${r.amount}`,
      ),
      row.due,
      row.name,
    );
  }
});

/* Each row: one entry's rates, override to default, and what Northwind's
   September would bill at $150/h on the client unless the row says, grouped
   as its last invoice was (summary with none). */
test('ready to invoice: the amount, each entry at the rate that bills it', () => {
  const rated = (
    rates: {
      rateOverride?: number | null;
      projectRate?: number | null;
      subClientRate?: number | null;
    },
    durationSeconds = 3600,
  ) => ({ ...work(IN_SEP), durationSeconds, ...rates });
  const thirds = [1, 2, 3].map((i) => ({ ...rated({}, 1200), id: `e${i}` }));
  /* Two 20-minute entries apart under `split`: two lines at $99.99 bill
     $66.00, one bills $65.99. */
  const pair = (split: Record<string, unknown>[]) =>
    split.map((over, i) => ({ ...rated({}, 1200), id: `p${i}`, ...over }));
  const august = (sequenceNo: number, groupingMode: GroupingMode) => ({
    ...inv('2026-08-01', '2026-08-31'),
    sequenceNo,
    groupingMode,
  });
  for (const [name, entries, rate, defaultRate, amount, invoices = []] of [
    [
      'the override first',
      [rated({ rateOverride: 200, projectRate: 100 })],
      150,
      50,
      200,
    ],
    ['then the project', [rated({ projectRate: 100 })], 150, 50, 100],
    ['then the sub-client', [rated({ subClientRate: 120 })], 150, 50, 120],
    ['then the client', [rated({})], 150, 50, 150],
    ['then the default', [rated({})], null, 50, 50],
    ['a zero rate bills nothing', [rated({ rateOverride: 0 })], 150, 50, 0],
    ['no rate anywhere bills nothing', [rated({})], null, null, 0],
    [
      'hours rounded per entry, as printed',
      [rated({}, 1200), { ...rated({}, 1200), id: 'e2' }],
      100,
      null,
      66,
    ],
    ['one line per rate, priced once', thirds, 99.99, null, 98.99],
    [
      'grouped as the last invoice was',
      thirds,
      99.99,
      null,
      99,
      [august(1, 'entry')],
    ],
    [
      'the most recent invoice decides',
      thirds,
      99.99,
      null,
      98.99,
      [august(2, 'summary'), august(1, 'entry')],
    ],
    [
      'by task, a line per name',
      pair([{ taskName: 'Audit' }, { taskName: 'Review' }]),
      99.99,
      null,
      66,
      [august(1, 'task')],
    ],
    [
      'by project, a line per project',
      pair([
        { projectId: 'p1', projectName: 'Audit' },
        { projectId: 'p2', projectName: 'Review' },
      ]),
      99.99,
      null,
      66,
      [august(1, 'project')],
    ],
    [
      'by day, in the billing zone: 03:00 UTC Sep 21 is Sep 20',
      pair([{}, { startedAt: '2026-09-21T03:00:00Z' }]),
      99.99,
      null,
      65.99,
      [august(1, 'day')],
    ],
  ] as const) {
    const [row] = unbilledDue(
      {
        clients: [
          {
            id: 'c1',
            name: 'Northwind',
            schedule: { period: 'monthly' },
            rate,
            currency: 'EUR',
          },
        ],
        entries: [...entries],
        invoices: [...invoices],
        defaultRate,
      },
      '2026-10-03',
      'America/Chicago',
    );
    assert.deepEqual([row?.amount, row?.currency], [amount, 'EUR'], name);
  }
});
