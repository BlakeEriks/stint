# Tasks: Mark a client's entries billed elsewhere through a date

**Input**: [plan.md](plan.md), [spec.md](spec.md), [contracts/](contracts/)

Tests come first where Constitution V asks.

## Phase 1: User Story 1 + 2 — Mark and unmark through a date (P1, P2)

- [ ] T001 [US1] [US2] Tests in `apps/web/test/routes.test.ts`: `GET` counts what a date marks and unmarks and writes nothing; `PUT` marks on or before the date in the billing zone and unmarks after; entries on an invoice, running entries and another client's are untouched; clearing unmarks all; the current date reads from the marks; another user's client is `404`; a bad date is `422`
- [ ] T002 [US1] `BilledElsewhereQuery`, `SetBilledElsewhere`, `BilledElsewhere` in `packages/schema/src/clients.ts`
- [ ] T003 [US1] [US2] `apps/web/src/app/api/v1/clients/[id]/billed-elsewhere/route.ts`
- [ ] T004 [US1] [US2] Its mock in `apps/web/src/mocks/handlers.ts`, its calls in `apps/web/src/lib/client/api.ts`, its key in `packages/client/src/query-keys.ts`
- [ ] T005 [US1] [US2] Stories in `client-list.stories.tsx`: marking confirms with counts; clearing unmarks; nothing to change disables the confirm
- [ ] T006 [US1] [US2] `apps/web/src/components/billed-elsewhere.tsx`, rendered by `client-dialog.tsx` when editing

## Phase 2: Removals (Constitution VII)

- [ ] T007 The entry dialog's checkbox, its story and its jsdom test
- [ ] T008 `invoicedElsewhere` on `PATCH /entries/:id`: schema, route, `invoiced-elsewhere.ts`, its refusals, route tests, mock and parity cases

## Phase 3: Polish

- [ ] T009 Docs: `docs/api.md`
- [ ] T010 Verify: doc drift, `pnpm verify:static`, `verify:db`, seen in the app
