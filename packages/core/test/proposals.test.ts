import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markProposals } from '../src/proposals.ts';

const at = (h: number) => `2026-11-24T${String(h).padStart(2, '0')}:00:00.000Z`;
const proposal = (key: string, from: number, to: number) => ({
  key,
  title: key,
  startedAt: at(from),
  endedAt: at(to),
});
const entry = (
  from: number,
  to: number | null,
  calendarEvent: string | null = null,
) => ({
  startedAt: at(from),
  endedAt: to === null ? null : at(to),
  calendarEvent,
});

test('logged goes, overlapping is marked, the rest are plain', () => {
  const cases: [string, ReturnType<typeof entry>[], [string, boolean][]][] = [
    ['nothing logged', [], [['sync', false]]],
    ['made from it', [entry(15, 16, 'sync')], []],
    ['made from another event', [entry(15, 16, 'other')], [['sync', true]]],
    ['an entry across its hours', [entry(14, 17)], [['sync', true]]],
    ['touching ends', [entry(14, 15), entry(16, 17)], [['sync', false]]],
    ['a running entry reaches now', [entry(14, null)], [['sync', true]]],
  ];
  const now = new Date(at(18));
  for (const [name, entries, expected] of cases)
    assert.deepEqual(
      markProposals([proposal('sync', 15, 16)], entries, now).map((p) => [
        p.key,
        p.overlapping,
      ]),
      expected,
      name,
    );
});
