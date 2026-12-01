import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedEvents, NotACalendar } from '../src/ics.ts';

const NY = 'America/New_York';

/** A feed of `events`, each the lines between BEGIN and END:VEVENT. */
const feed = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...events.map((e) => `BEGIN:VEVENT\n${e.trim()}\nEND:VEVENT`),
    'END:VCALENDAR',
  ].join('\n');

/** November 2026, in which New York leaves daylight time on the 1st. */
const NOVEMBER = {
  from: new Date('2026-10-26T00:00:00Z'),
  to: new Date('2026-12-01T00:00:00Z'),
};
const read = (ics: string, email: string | null = 'me@example.com') =>
  feedEvents(ics, NOVEMBER, { tz: NY, email }).map(
    (e) => `${e.key} ${e.title} ${e.startedAt}–${e.endedAt}`,
  );

test('which events are proposals', () => {
  const cases: [string, string, string[]][] = [
    [
      'a timed event, in UTC',
      'UID:a\nSUMMARY:Sync\nDTSTART:20261124T150000Z\nDTEND:20261124T154500Z',
      ['a Sync 2026-11-24T15:00:00.000Z–2026-11-24T15:45:00.000Z'],
    ],
    [
      'an IANA TZID the feed does not define',
      'UID:a\nSUMMARY:Sync\nDTSTART;TZID=America/Chicago:20261124T090000\nDURATION:PT30M',
      ['a Sync 2026-11-24T15:00:00.000Z–2026-11-24T15:30:00.000Z'],
    ],
    [
      'a floating time reads in her zone',
      'UID:a\nSUMMARY:Sync\nDTSTART:20261124T100000\nDTEND:20261124T101530',
      ['a Sync 2026-11-24T15:00:00.000Z–2026-11-24T15:15:30.000Z'],
    ],
    [
      'a TZID nobody knows reads in her zone',
      'UID:a\nSUMMARY:Sync\nDTSTART;TZID=Nowhere:20261124T100000\nDURATION:PT1H',
      ['a Sync 2026-11-24T15:00:00.000Z–2026-11-24T16:00:00.000Z'],
    ],
    [
      'no title',
      'UID:a\nDTSTART:20261124T150000Z\nDURATION:PT1H',
      ['a  2026-11-24T15:00:00.000Z–2026-11-24T16:00:00.000Z'],
    ],
    [
      'all day',
      'UID:a\nSUMMARY:Holiday\nDTSTART;VALUE=DATE:20261126\nDTEND;VALUE=DATE:20261127',
      [],
    ],
    ['zero length', 'UID:a\nSUMMARY:Reminder\nDTSTART:20261124T150000Z', []],
    [
      'cancelled',
      'UID:a\nSUMMARY:Sync\nSTATUS:CANCELLED\nDTSTART:20261124T150000Z\nDURATION:PT1H',
      [],
    ],
    [
      'declined by her',
      'UID:a\nSUMMARY:Sync\nDTSTART:20261124T150000Z\nDURATION:PT1H\nATTENDEE;PARTSTAT=DECLINED:mailto:Me@Example.com',
      [],
    ],
    [
      'declined by someone else',
      'UID:a\nSUMMARY:Sync\nDTSTART:20261124T150000Z\nDURATION:PT1H\nATTENDEE;PARTSTAT=DECLINED:mailto:them@example.com\nATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com',
      ['a Sync 2026-11-24T15:00:00.000Z–2026-11-24T16:00:00.000Z'],
    ],
    [
      'outside the range',
      'UID:a\nSUMMARY:Sync\nDTSTART:20261224T150000Z\nDURATION:PT1H',
      [],
    ],
  ];
  for (const [name, event, expected] of cases)
    assert.deepEqual(read(feed(event)), expected, name);
});

test('with no email, an attendee declining hides nothing', () => {
  assert.equal(
    read(
      feed(
        'UID:a\nDTSTART:20261124T150000Z\nDURATION:PT1H\nATTENDEE;PARTSTAT=DECLINED:mailto:me@example.com',
      ),
      null,
    ).length,
    1,
  );
});

test('a recurring event: each occurrence, across a DST change, less removed and moved ones', () => {
  const ics = feed(
    `UID:standup
SUMMARY:Standup
DTSTART;TZID=America/New_York:20261029T090000
DURATION:PT15M
RRULE:FREQ=DAILY;COUNT=6
EXDATE;TZID=America/New_York:20261031T090000`,
    `UID:standup
SUMMARY:Standup, later
RECURRENCE-ID;TZID=America/New_York:20261102T090000
DTSTART;TZID=America/New_York:20261102T110000
DTEND;TZID=America/New_York:20261102T111500`,
    `UID:standup
SUMMARY:Standup
STATUS:CANCELLED
RECURRENCE-ID;TZID=America/New_York:20261103T090000
DTSTART;TZID=America/New_York:20261103T090000
DURATION:PT15M`,
  );
  assert.deepEqual(read(ics), [
    // 9:00 daylight time is 13:00 UTC; standard time, 14:00.
    'standup/2026-10-29T13:00:00.000Z Standup 2026-10-29T13:00:00.000Z–2026-10-29T13:15:00.000Z',
    'standup/2026-10-30T13:00:00.000Z Standup 2026-10-30T13:00:00.000Z–2026-10-30T13:15:00.000Z',
    'standup/2026-11-01T14:00:00.000Z Standup 2026-11-01T14:00:00.000Z–2026-11-01T14:15:00.000Z',
    // Moved, it keeps its original start in its key.
    'standup/2026-11-02T14:00:00.000Z Standup, later 2026-11-02T16:00:00.000Z–2026-11-02T16:15:00.000Z',
  ]);
});

test('a feed’s own VTIMEZONE names its zone, as Outlook’s do', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VTIMEZONE',
    'TZID:Eastern Standard Time',
    'BEGIN:STANDARD',
    'DTSTART:16011104T020000',
    'RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11',
    'TZOFFSETFROM:-0400',
    'TZOFFSETTO:-0500',
    'END:STANDARD',
    'BEGIN:DAYLIGHT',
    'DTSTART:16010311T020000',
    'RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3',
    'TZOFFSETFROM:-0500',
    'TZOFFSETTO:-0400',
    'END:DAYLIGHT',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    'UID:o',
    'SUMMARY:Review',
    'DTSTART;TZID=Eastern Standard Time:20261124T100000',
    'DTEND;TZID=Eastern Standard Time:20261124T110000',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\n');
  assert.deepEqual(read(ics), [
    'o Review 2026-11-24T15:00:00.000Z–2026-11-24T16:00:00.000Z',
  ]);
});

test('an endless rule stops at the end of the range', () => {
  const ics = feed(
    'UID:w\nSUMMARY:Weekly\nDTSTART:20200105T150000Z\nDURATION:PT1H\nRRULE:FREQ=WEEKLY',
  );
  assert.equal(read(ics).length, 5);
});

test('what isn’t a calendar is refused', () => {
  for (const text of ['<html>Sign in</html>', 'BEGIN:VCARD\nEND:VCARD', ''])
    assert.throws(
      () => feedEvents(text, NOVEMBER, { tz: NY }),
      NotACalendar,
      text,
    );
});
