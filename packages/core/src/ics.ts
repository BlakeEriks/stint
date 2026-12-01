import ICAL from 'ical.js';
import { localDateTimeToInstant, isValidTimeZone } from './calendar.ts';

/**
 * A calendar feed's events, as proposals for entries (#783).
 *
 * Its own export, `@stint/core/ics`, so only the server loads `ical.js`:
 * the apps' bundles import `@stint/core` and never reach this file.
 */

/** One occurrence of a timed event. */
export interface FeedEvent {
  /** The event's `UID`, and for a recurring one the occurrence's original
      start: what an entry made from it remembers, so a moved event still
      reads as logged. */
  key: string;
  title: string;
  startedAt: string;
  endedAt: string;
}

/** The text isn't an iCalendar file. */
export class NotACalendar extends Error {
  constructor() {
    super('Not an iCalendar file');
    this.name = 'NotACalendar';
  }
}

/** A runaway rule stops here: twenty years of a daily meeting. */
const MAX_OCCURRENCES = 7_300;

/**
 * The timed events in `ics` that touch `[from, to)`, recurrences expanded,
 * in start order. All-day, zero-length and cancelled events never count, nor
 * one `email` has declined. A time with no zone the feed defines reads in
 * `tz`.
 */
export function feedEvents(
  ics: string,
  range: { from: Date; to: Date },
  opts: { tz: string; email?: string | null },
): FeedEvent[] {
  const root = parse(ics);
  const zones = new Map(
    root
      .getAllSubcomponents('vtimezone')
      .map((c) => new ICAL.Timezone(c))
      .map((z) => [z.tzid, z]),
  );
  const at = (time: ICAL.Time, tzid: string | undefined) =>
    instant(time, tzid, zones, opts.tz);

  const events = root
    .getAllSubcomponents('vevent')
    .map((c) => new ICAL.Event(c));
  /* A moved or edited occurrence is its own VEVENT; the master skips the
     one it replaces. */
  const replaced = new Set(
    events
      .filter((e) => e.isRecurrenceException())
      .map((e) => occurrenceKey(e, e.recurrenceId, at)),
  );

  const out: FeedEvent[] = [];
  const add = (e: ICAL.Event, key: string, start: Date, seconds: number) => {
    const end = new Date(start.getTime() + seconds * 1000);
    if (end <= range.from || start >= range.to || seconds <= 0) return;
    out.push({
      key,
      title: e.summary ?? '',
      startedAt: start.toISOString(),
      endedAt: end.toISOString(),
    });
  };

  for (const e of events) {
    if (!counts(e, opts.email)) continue;
    const seconds = e.duration.toSeconds();
    const tzid = zoneOf(e.startDate);
    if (e.isRecurrenceException()) {
      add(
        e,
        occurrenceKey(e, e.recurrenceId, at),
        at(e.startDate, tzid),
        seconds,
      );
    } else if (e.isRecurring()) {
      const it = e.iterator();
      for (let n = 0, next = it.next(); next && n < MAX_OCCURRENCES; n++) {
        const start = at(next, tzid);
        if (start >= range.to) break;
        const key = `${e.uid}/${start.toISOString()}`;
        if (!replaced.has(key)) add(e, key, start, seconds);
        next = it.next();
      }
    } else {
      add(e, e.uid, at(e.startDate, tzid), seconds);
    }
  }

  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

function parse(ics: string): ICAL.Component {
  let jcal: unknown;
  try {
    jcal = ICAL.parse(ics);
  } catch {
    throw new NotACalendar();
  }
  // Several calendars in one file is no feed a provider publishes.
  if (!Array.isArray(jcal) || jcal[0] !== 'vcalendar') throw new NotACalendar();
  return new ICAL.Component(jcal as never);
}

/** Timed, with length, not cancelled, and not declined by her. */
function counts(e: ICAL.Event, email: string | null | undefined) {
  if (e.startDate.isDate) return false;
  const status = e.component.getFirstPropertyValue('status');
  if (String(status ?? '').toUpperCase() === 'CANCELLED') return false;
  if (!email) return true;
  const me = `mailto:${email.toLowerCase()}`;
  return !e.component
    .getAllProperties('attendee')
    .some(
      (p) =>
        String(p.getFirstValue()).toLowerCase() === me &&
        String(p.getParameter('partstat') ?? '').toUpperCase() === 'DECLINED',
    );
}

const occurrenceKey = (
  e: ICAL.Event,
  original: ICAL.Time,
  at: (t: ICAL.Time, tzid: string | undefined) => Date,
) =>
  `${e.uid}/${at(original, zoneOf(original) ?? zoneOf(e.startDate)).toISOString()}`;

/** The `TZID` a time was written with: `ical.js` keeps the name, and a
    zone only when the feed defines it. An occurrence it expands keeps
    neither, so its master's is passed along. */
function zoneOf(time: ICAL.Time): string | undefined {
  const named = (time as { timezone?: string }).timezone;
  if (named) return named;
  const tzid = time.zone?.tzid;
  return tzid && tzid !== 'floating' ? tzid : undefined;
}

/**
 * The instant a feed's time means. UTC is itself; a `TZID` reads by the
 * feed's own `VTIMEZONE`, else as an IANA zone; anything else floats, and
 * reads in `tz`.
 */
function instant(
  time: ICAL.Time,
  tzid: string | undefined,
  zones: Map<string, ICAL.Timezone>,
  tz: string,
): Date {
  if (time.zone === ICAL.Timezone.utcTimezone) return time.toJSDate();
  const defined = tzid ? zones.get(tzid) : undefined;
  if (defined) {
    const t = time.clone();
    t.zone = defined;
    return new Date(t.toUnixTime() * 1000);
  }
  const zone = tzid && isValidTimeZone(tzid) ? tzid : tz;
  const pad = (n: number) => String(n).padStart(2, '0');
  const wall = localDateTimeToInstant(
    `${time.year}-${pad(time.month)}-${pad(time.day)}`,
    `${pad(time.hour)}:${pad(time.minute)}`,
    zone,
  );
  return new Date(wall.getTime() + time.second * 1000);
}
