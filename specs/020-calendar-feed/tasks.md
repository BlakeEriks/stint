# Tasks: Meetings on my calendar show on the Stint calendar, ready to log

**Input**: `specs/020-calendar-feed/` (plan.md, spec.md, research.md, data-model.md, contracts/api.md)

## Phase 1: Foundational

- [ ] T001 Migration: `calendar_feeds` with RLS and the connected-app fence; `time_entries.calendar_event`; `scripts/verify-schema.mjs`
- [ ] T002 RLS tests first in `apps/web/test/rls.test.ts`: `calendar_feeds` own rows only, and fenced from a connected app
- [ ] T003 Core tests first in `packages/core/test/ics.test.ts`: timed, all-day, zero-length, cancelled, declined, recurrence with `EXDATE` and a moved occurrence, a DST change, `TZID` with and without `VTIMEZONE`, not a calendar
- [ ] T004 `feedEvents()` in `packages/core/src/ics.ts`, exported as `@stint/core/ics`
- [ ] T005 Core tests first, then `markProposals()` in `packages/core/src/proposals.ts`: logged, overlapping, neither, a running entry
- [ ] T006 Schemas in `packages/schema`: the feed's shapes, `calendarEvent` on an entry, `FEED_UNREADABLE`

## Phase 2: User Story 3, the link (P2, first since US1 needs a feed)

- [ ] T007 [US3] Route tests first in `apps/web/test/routes.test.ts`: save, describe without the link, replace, remove; refused for an internal address, a redirect to one, a failing read, not a calendar
- [ ] T008 [US3] `readFeed()` in `apps/web/src/lib/feed.ts`; `/api/v1/calendar-feed` route
- [ ] T009 [US3] Stories, then the Settings section `calendar-feed-section.tsx`: none, saved, refused

## Phase 3: User Story 1 and 2, proposals (P1, P2)

- [ ] T010 [US1] Route tests first: events for a period, `status: none` with no feed, an entry created with `calendarEvent` answers it
- [ ] T011 [US1] `/api/v1/calendar-feed/events`; `calendar_event` on `POST /entries`; the email on the session
- [ ] T012 [US1] Stories first in `calendar.stories.tsx`: proposals drawn, pressing one opens Add entry filled; logged gone with ◷; overlap in its lane
- [ ] T013 [US1] `useCalendar` proposals and shared lanes; `ProposalBlock`; `EntryDialog` seed with task and event; the fake routes

## Phase 4: User Story 4, a failing feed (P3)

- [ ] T014 [US4] Story first, then the line under the grid

## Phase 5: Polish

- [ ] T015 `docs/api.md`, `docs/data-model.md`
- [ ] T016 Verify: doc drift, `pnpm verify:static`, `TT=tt_783 pnpm db:setup && TT=tt_783 pnpm verify:db`, `pnpm test:auth`, seen in local Stint
