# Research: calendar feed

## Parsing

- **Decision**: `ical.js` 2, in `@stint/core` behind `@stint/core/ics`.
- **Rationale**: It expands `RRULE` with `EXDATE`, reads each feed's own
  `VTIMEZONE` (Outlook's Windows zone names included), and does no I/O, so
  it fits Principle IV. A hand parser would re-solve recurrence and DST.
- **Alternatives**: `node-ical` fetches and reads files itself; `rrule`
  expands rules but parses no calendar.
- **Zones**: a `TZID` with no `VTIMEZONE` in the feed is read as that IANA
  zone through `localDateTimeToInstant()`; a floating time, in her zone.
- **Moved occurrences**: an exception (`RECURRENCE-ID`) is its own event,
  and the master skips the occurrence it replaces.

## Fetching a pasted link

- **Decision**: Node's `https.request` with a `lookup` that returns only
  the address already checked; each redirect hop checked again; `http:`
  refused; `webcal:` read as `https:`.
- **Rationale**: A check before `fetch()` is a race: DNS can answer a
  public address to the check and a private one to the connect.
- **Refused ranges**: `net.BlockList` of loopback, private, CGNAT,
  link-local, multicast, reserved and unspecified, v4 and v6, and a v6
  address that maps a v4 one.
- **Limits**: 10 s, 5 MB, 5 redirects.

## Logged

- **Decision**: `time_entries.calendar_event`: the event's `UID` for a
  single event, `UID` and the occurrence's original start for a recurring
  one. Set on create only; no route changes it.
- **Alternatives**: a match by time mislabels an entry that only sits at a
  meeting's hours; that case is "overlapping".

## Where proposals travel

- **Decision**: their own route, read by their own query.
- **Rationale**: A slow or failing feed must not hold back `GET /calendar`,
  which paints the grid.

## Declined

- **Decision**: the session carries the email in the caller's token; an
  attendee with that email and `PARTSTAT=DECLINED` drops the event.
