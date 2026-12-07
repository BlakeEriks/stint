# Implementation Plan: Meetings on my calendar show on the Stint calendar, ready to log

**Branch**: `calendar-feed` | **Date**: 2026-12-01 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/020-calendar-feed/spec.md`

## Summary

A new table, `calendar_feeds`, holds one link per account, readable by its
owner alone and fenced from connected apps. `/api/v1/calendar-feed` saves
(after reading it once), describes (host and date, never the link) and
removes it; `/api/v1/calendar-feed/events` reads the feed for a period and
answers its proposals, or why it couldn't. The read is a guarded HTTPS GET
in `apps/web/src/lib/feed.ts`: every hop's host is resolved, refused if any
address is internal, and connected to that checked address alone, so a
DNS answer can't change between the check and the connect. Parsing and
recurrence are pure, in `@stint/core/ics` over `ical.js`. An entry gains
`calendar_event`, the occurrence it came from. The web calendar lays
proposals into lanes beside entries, marks overlaps, and drops logged ones.

## Technical Context

**Language/Version**: TypeScript, Next.js route handlers, React 19

**Primary Dependencies**: `ical.js` 2 (Mozilla, MPL-2.0, no dependencies) in
`@stint/core`, behind its own `./ics` export so neither app's client bundle
carries it; Node's `https`, `dns` and `net.BlockList` in the route

**Storage**: `calendar_feeds (user_id pk, url, saved_at)`;
`time_entries.calendar_event text null`

**Testing**: `packages/core/test/ics.test.ts`, `packages/core/test/proposals.test.ts`;
`apps/web/test/routes.test.ts` (save, describe, remove, internal address,
redirect to one, failing feed, events, an entry's `calendarEvent`);
`apps/web/test/rls.test.ts` (cross-user and connected-app cases for
`calendar_feeds`); stories in `calendar.stories.tsx`,
`settings-page.stories.tsx`, `entry-dialog.stories.tsx`

**Target Platform**: The web app. macOS and the phone ignore `calendarEvent`.

**Constraints**: No new fixed cost, no background job; a read gives up after
10 s, 5 MB or 5 redirects

## Constitution Check

| Principle | Applies | How the design meets it |
| --- | --- | --- |
| I. Never silently modifies user data | Yes | A proposal is never written; an entry exists only after she saves Add entry. A moved event leaves its entry as it was. |
| II. Logic written twice has a parity test | No | Parsing lives in core once; marking lives in core once. |
| III. Every client through `/api/v1` | Yes | Two routes; the calendar reads proposals through them. |
| IV. `packages/core` does no I/O | Yes | `feedEvents()` takes the feed's text; the route fetches. |
| V. Tests first where a regression is silent | Yes | As Testing above: core, routes, RLS, one story per state. |
| VI. Every press answers in the same frame | Yes | Save link shows **Checking…** (the server decides); Remove is pending (not undone); a proposal's Add entry is the existing predicted create, so its proposal goes at once as the entry lands. |
| VII. A feature names what it removes | Yes | Nothing: no existing state covers a calendar source. |

## Source Code (repository root)

```text
supabase/migrations/<ts>_calendar_feeds.sql        table, policies, fence; entry column
packages/core/src/ics.ts                           feedEvents(), behind `@stint/core/ics`
packages/core/src/proposals.ts                     markProposals()
packages/schema/src/calendar-feed.ts               request and response shapes; FEED_UNREADABLE
packages/schema/src/entries.ts                     calendarEvent on an entry
apps/web/src/lib/feed.ts                           readFeed(): guarded fetch, refusals
apps/web/src/lib/auth.ts                           the caller's email on the session
apps/web/src/app/api/v1/calendar-feed/route.ts     GET, PUT, DELETE
apps/web/src/app/api/v1/calendar-feed/events/route.ts
apps/web/src/app/api/v1/entries/route.ts           calendar_event on create
apps/web/src/lib/client/use-calendar.ts            proposals per day, lanes shared
apps/web/src/components/day-column.tsx             ProposalBlock; ◷ on an entry
apps/web/src/components/calendar.tsx               legend, failed line
apps/web/src/components/entry-dialog.tsx           a seed with a task and an event
apps/web/src/components/calendar-feed-section.tsx  Settings
apps/web/src/mocks/*                               the fake routes
scripts/verify-schema.mjs                          the new table
docs/api.md, docs/data-model.md
```
