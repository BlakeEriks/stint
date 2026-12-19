import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceReminders } from '../src/reminders.ts';

const TODAY = '2026-12-02';

const due = (periodStart: string, periodEnd: string) => ({
  clientId: 'c1',
  clientName: 'Acme',
  amount: 4250,
  currency: 'USD',
  periodStart,
  periodEnd,
});

const overdue = (daysLate: number, clientName: string | null = 'Acme') => ({
  invoiceId: 'i1',
  clientId: 'c1',
  invoiceNumber: 'INV-0042',
  clientName,
  amount: 1200.5,
  currency: 'USD',
  daysLate,
});

/* Each row: the inbox's items today, and the reminders sent for them. An
   item counts for 3 days after it appears: a period from the day after it
   ends, an invoice from the day it passes the inbox's 7-day grace. */
test('an item is reminded for 3 days after it reaches the inbox', () => {
  for (const [what, items, want] of [
    [
      'a month that ended yesterday',
      { due: [due('2026-11-01', '2026-11-30')], overdue: [] },
      [
        {
          kind: 'due',
          ref: 'c1:2026-11-01',
          subject: 'Acme: November is ready to invoice',
          body: '$4,250.00 of work for Acme from November is unbilled.',
        },
      ],
    ],
    [
      'a half month that ended 3 days ago',
      { due: [due('2026-11-16', '2026-11-29')], overdue: [] },
      [
        {
          kind: 'due',
          ref: 'c1:2026-11-16',
          subject: 'Acme: Nov 16 – 29 is ready to invoice',
          body: '$4,250.00 of work for Acme from Nov 16 – 29 is unbilled.',
        },
      ],
    ],
    [
      'a period that ended 4 days ago',
      { due: [due('2026-11-22', '2026-11-28')], overdue: [] },
      [],
    ],
    [
      'an invoice on its first day overdue',
      { due: [], overdue: [overdue(8)] },
      [
        {
          kind: 'overdue',
          ref: 'i1',
          subject: 'INV-0042 to Acme is 8 days late',
          body: 'INV-0042 to Acme, for $1,200.50, was due Nov 24.',
        },
      ],
    ],
    [
      'an invoice on its third day overdue',
      { due: [], overdue: [overdue(10)] },
      [
        {
          kind: 'overdue',
          ref: 'i1',
          subject: 'INV-0042 to Acme is 10 days late',
          body: 'INV-0042 to Acme, for $1,200.50, was due Nov 22.',
        },
      ],
    ],
    ['an invoice overdue 4 days', { due: [], overdue: [overdue(11)] }, []],
    [
      'an invoice with no client name',
      { due: [], overdue: [overdue(8, null)] },
      [
        {
          kind: 'overdue',
          ref: 'i1',
          subject: 'INV-0042 is 8 days late',
          body: 'INV-0042, for $1,200.50, was due Nov 24.',
        },
      ],
    ],
  ] as const) {
    assert.deepEqual(
      invoiceReminders(
        { due: [...items.due], overdue: [...items.overdue] },
        TODAY,
      ),
      want,
      what,
    );
  }
});
