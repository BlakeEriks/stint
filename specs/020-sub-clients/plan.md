# Implementation Plan: A client can have sub-clients

**Branch**: `sub-clients` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/020-sub-clients/spec.md`

## Summary

A client gains sub-clients: who the work is for, under who pays. A
sub-client is a row in a new `sub_clients` table, and a project may point
at one of its own client's through `projects.sub_client_id`. The project's
`client_id` stays the payer, so invoices, drafts and unbilled amounts keep
gathering a client's time exactly as they do today. What changes is the
three things a sub-client adds: a color and a name wherever a project is
shown, a level in the rate chain, and a grouping on the invoice.
[research.md](research.md) says why this isn't `clients.parent_id`.

## Technical Context

**Language/Version**: TypeScript 5 (web, core, schema, phone), Swift
(macOS), SQL (Postgres 15)

**Primary Dependencies**: Next.js route handlers, Supabase, Zod, TanStack
Query through `useOptimisticMutation`, Expo

**Storage**: Supabase Postgres with RLS; four new migrations

**Testing**: `node --test` against real Postgres (`routes`, `invoices`,
`rates`, `rls`, `mocks-parity`), `packages/core/test`, Vitest for
`test/ui` and stories, XCTest, `apps/mobile/test`

**Target Platform**: web, macOS menu bar, iOS and Android

**Project Type**: monorepo: web app with API, native Mac app, Expo app

**Performance Goals**: none new. `GET /clients` gains one flat read

**Constraints**: no embedded PostgREST joins, which the route tests' shim
lacks; record ids are client-generated; a sub-client is archived, never
deleted

**Scale/Scope**: eight or fewer sub-clients per client, no limit set. One
table, one column, one grouping, one rate level; one screen redrawn, two
dialogs, three lookups

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle (`.specify/memory/constitution.md`) | Applies | How the design meets it |
| --- | --- | --- |
| I. Never silently modifies user data | Yes | No project becomes a sub-client or moves unless the user does it; the migrations backfill nothing. A project that changes client loses its sub-client because it can't keep one of a client it left, and the dialog's one Client field shows that choice |
| II. Logic written twice has a parity test | Yes | The rate chain's new level goes into `LEVELS` in `rates.test.ts`, so `resolve_entry_rate` and `resolveRate` are compared for every combination, zero included, and `unbilled_by_client` against `buildLineItems`. The mock's `rateOf` and client rows stay under `mocks-parity.test.ts` |
| III. Every client through `/api/v1`; server owns timer truth | Yes | Sub-clients are read inside `GET /clients` and written through three routes; no Server Action. The timer routes don't change |
| IV. `packages/core` does no I/O | Yes | The rate level, the grouping, the export column and `firstUnusedColor` are pure functions |
| V. Tests first where a regression is silent, in one suite per kind of code | Yes | Routes in `routes.test.ts` and `invoices.test.ts`; the table's cross-user case and the connected-app refusal in `rls.test.ts`; rates in `rates.test.ts`; core in `packages/core/test`; the phone's lookup in `apps/mobile/test`; each acceptance scenario a story |
| VI. Every press answers in the same frame | Yes | Adding and editing a sub-client is a validated form, so the button shows pending, as the client form does. Archive, restore and moving a project are predicted through `useOptimisticMutation`, with `predictArchive` and `predictSave` taught the nested rows |
| VII. A feature names what it removes | Yes | See below |

**What this removes**

- **The Clients heading's add buttons** and the `inHeading` media-query
  branch in `ClientGroup`: the adds have one place at every width.
- **The project picker row's own client lookup**
  (`project-picker.tsx`): it reads `useProjectClients` like every other
  surface.
- **`month_revenue` and `revenue_by_project`**, their three parity tests
  in `rates.test.ts`, and their rows in `docs/data-model.md`. No screen
  reads them, and each would otherwise need the new rate level.
- **`client-list.test.tsx`'s grouping and rate-source cases**, once the
  `Screens/Clients` stories assert the same rows.

**Additional constraints**: a sub-client is archived, never deleted; ids
are client-generated; issued invoices aren't touched; no new fixed cost.
`docs/positioning.md` gains the line the spec assumes, beside "Not an
agency".

No violations, so Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/020-sub-clients/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/api.md
├── design/              # clients.html, home.html, new-invoice.html
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
supabase/migrations/
  <ts>_sub_clients.sql             # table, RLS, fence, projects.sub_client_id
  <ts>_revenue_by_sub_client.sql   # the month's rows keyed by who the work is for
  <ts>_sub_client_rate.sql         # resolve_rate's level, its callers, two drops
  <ts>_group_by_sub_client.sql     # the grouping_mode check
supabase/seed.sql                  # resolve_rate's new argument

packages/core/src/
  rates.ts                         # subClientRate, the 'sub_client' source
  invoice.ts                       # GroupingMode, BillableEntry, describe, sort
  export.ts                        # the Sub-client column
  colors.ts                        # firstUnusedColor (new)
packages/schema/src/
  clients.ts                       # SubClient, Client.subClients, Project.subClientId
  invoicing.ts                     # GroupingMode, rateSource
packages/client/src/query-keys.ts  # predictArchive / predictSave on nested rows

apps/web/src/app/api/v1/
  clients/route.ts, clients/[id]/route.ts          # subClients on the read
  clients/[id]/sub-clients/route.ts                # POST (new)
  sub-clients/[id]/route.ts                        # PATCH, DELETE (new)
  projects/route.ts, projects/[id]/route.ts        # subClientId, archived filter
  exports/entries/route.ts
apps/web/src/lib/
  rows.ts                          # SUB_CLIENT_COLUMNS, project columns, toClientOf
  drafts.ts                        # each entry's sub-client name and rate
  stats.ts                         # month rows keyed by who the work is for
apps/web/src/lib/client/
  use-project-colors.ts            # the one rule for color and name
  api.ts
apps/web/src/components/
  client-list.tsx                  # bands, the guide line, adds at the end
  sub-client-dialog.tsx            # new, with its form
  client-picker.tsx                # sub-clients indented, when asked
  project-dialog.tsx               # the Client field sets both ids
  project-picker.tsx, project-rate.tsx, color-picker.tsx
  invoice-new.tsx                  # "By sub-client", offered when there is one
  *.stories.tsx                    # one story per acceptance scenario
apps/web/src/mocks/                # fixtures, handlers, derive
apps/web/test/                     # routes, invoices, rates, rls, mocks-parity, ui

apps/macos/Sources/Stint/          # API.swift, TimerModel.projectColors
apps/mobile/src/screen-state.ts    # projectLookup

docs/                              # positioning, data-model, api, voice
.claude/rules/web-ui.md            # the color rule and the picker row
```

**Structure Decision**: the existing layout. One new table reaches the
clients through the client list they already read, so the Mac app and the
phone change one lookup each and no screen.

## Build order

Each step leaves the app working, and the third story can be cut without
touching the first two.

1. **See who the work is for (P1)**: the `sub_clients` migration; schema
   and routes; the web lookup; the Clients screen and both dialogs; Home's
   keys; the Mac and phone lookups; the export's column.
2. **One invoice, read by sub-client (P2)**: the grouping in core, schema
   and the check; New invoice's option. Gathering the time needs nothing:
   `client_id` is still the payer.
3. **A sub-client's own rate (P3)**: `resolve_rate`'s level and its
   callers; `resolveRate`; the parity table; "from sub-client"; the rate
   field on the form. Until this lands the form has no rate field.

## Complexity Tracking

None.
