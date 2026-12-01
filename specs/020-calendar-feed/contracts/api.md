# Contracts

## `GET /api/v1/calendar-feed`

`200 { feed: { host, savedAt } | null }`

## `PUT /api/v1/calendar-feed`

Body `{ url }`, `https://` or `webcal://`. Reads it once; `200 { feed }`, or
`422 FEED_UNREADABLE` with the reason, saving nothing.

## `DELETE /api/v1/calendar-feed`

`200 { feed: null }`. Entries made from it keep their `calendarEvent`.

## `GET /api/v1/calendar-feed/events?from&to&tz`

`200 { status: 'none' | 'ok' | 'failed', reason: string | null, events: [{ key, title, startedAt, endedAt }] }`

## `POST /api/v1/entries`

Gains optional `calendarEvent` (≤ 1024 chars). Every entry answers
`calendarEvent: string | null`.
