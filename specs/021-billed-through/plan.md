# Implementation Plan: Mark a client's entries billed elsewhere through a date

**Branch**: `billed-through` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/021-billed-through/spec.md`

## Summary

`/api/v1/clients/:id/billed-elsewhere` reads and sets how far a client's
work was billed outside Stint. `GET` answers the current date, read from
the marks, and what setting `?through` would mark and unmark. `PUT
{ through }` makes the client's finished entries on no invoice marked
exactly when they start on or before the date in the billing zone. The
client's Edit dialog gets one date field and a button under the form,
confirmed with `ConfirmDialog`. The entry dialog's checkbox and
`invoicedElsewhere` on `PATCH /entries/:id` go.

## Technical Context

**Language/Version**: TypeScript, Next.js App Router

**Primary Dependencies**: none new

**Storage**: no change; the existing `time_entries.invoiced_elsewhere`

**Testing**: `apps/web/test/routes.test.ts` (the route, against real
Postgres); the `Screens/Clients` story for the dialog

**Target Platform**: API and web

**Project Type**: Web app

**Performance Goals**: two reads and two updates per press

**Constraints**: no migration

**Scale/Scope**: one route, one schema, one dialog section; one field, its
checks and its UI removed

## Constitution Check

| Principle | Applies | How the design meets it |
| --- | --- | --- |
| I. Never silently modifies user data | Yes | Marks only on a confirmed press; a later entry before the date stays unmarked |
| II. Logic written twice has a parity test | No | Which entries a date marks and unmarks is written once, in core's `billedElsewhere`; `GET` counts its answer and `PUT` writes it by id |
| III. Every client through `/api/v1` | Yes | The dialog reads and writes the route |
| IV. `packages/core` does no I/O | Yes | The route reads and writes; core turns the date into an instant |
| V. Tests first | Yes | Route tests before the route; a story per state of the section |
| VI. Every press answers in the same frame | Yes | The button shows pending while counting; the confirm while writing |
| VII. A feature names what it removes | Yes | The checkbox, its story and test, the PATCH field with its test, mock and parity cases |

Additional Constraints: an issued invoice's entries are never touched
(`invoice_id is null` on every read and write); no new fixed cost.

## Project Structure

```text
specs/021-billed-through/
├── plan.md, research.md, data-model.md, quickstart.md, tasks.md
└── contracts/billed-elsewhere.md
```

```text
packages/schema/src/clients.ts                          # BilledElsewhere*
apps/web/src/app/api/v1/clients/[id]/billed-elsewhere/route.ts
apps/web/src/lib/client/api.ts                          # two calls
packages/client/src/query-keys.ts                       # its key
apps/web/src/components/billed-elsewhere.tsx            # the section
apps/web/src/components/client-dialog.tsx              # renders it
apps/web/src/components/client-list.stories.tsx        # its states
apps/web/src/mocks/handlers.ts                          # the route's mock
apps/web/test/routes.test.ts
docs/api.md
# removed
apps/web/src/components/entry-dialog.tsx               # the checkbox
apps/web/src/components/entry-dialog.stories.tsx
apps/web/test/ui/entry-dialog.test.tsx
packages/schema/src/entries.ts                          # the PATCH field
apps/web/src/app/api/v1/entries/[id]/route.ts
apps/web/src/lib/invoiced-elsewhere.ts
apps/web/test/mocks-parity.test.ts
```

**Structure Decision**: under the client, as `billed-elsewhere`: the date
is the client's, read from its entries.

## Complexity Tracking

None.
