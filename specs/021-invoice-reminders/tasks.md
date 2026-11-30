# Tasks: Email me when an invoice is due or overdue

**Input**: `specs/021-invoice-reminders/` (plan.md, spec.md, research.md, data-model.md, contracts/cron.md)

## Phase 1: Foundational

- [x] T001 Migration `supabase/migrations/<ts>_invoice_reminders.sql`: the setting, `private.reminders_sent`, `reminder_recipients()`, `claim_reminder()`, `release_reminder()`
- [x] T002 No RLS case: `private.reminders_sent` is in `private`, read by no user, as the sign-in throttle is
- [x] T003 Move `periodName()` to `packages/core/src/billing-period.ts`
- [x] T004 Core tests first in `packages/core/test/reminders.test.ts`: the window for each kind, the words, an invoice with no client name
- [x] T005 `invoiceReminders()` in `packages/core/src/reminders.ts`

## Phase 2: User Stories 1 and 2 (P1)

- [x] T006 [US1][US2] Route tests first in `apps/web/test/invoices.test.ts`, beside the inbox's `due` tests: the secret; a due and an overdue item each sent once over two runs; the daily limit; a failed send released
- [x] T007 [US1][US2] `apps/web/src/lib/mail.ts`, `apps/web/src/lib/reminders.ts`, `apps/web/src/lib/reminder-email.ts`, `apps/web/src/app/api/v1/cron/reminders/route.ts`, the cron in `apps/web/vercel.json`

## Phase 3: User Story 3 (P2)

- [x] T008 [US3] Route test: reminders off sends none
- [x] T009 [US3] `invoiceReminders` in `packages/schema/src/settings.ts`, `apps/web/src/lib/rows.ts`, `apps/web/src/mocks/db.ts`
- [x] T010 [US3] Story first in `apps/web/src/components/settings-page.stories.tsx`: unchecking saves; then the checkbox in `settings-form.tsx`

## Phase 4: Polish

- [x] T011 Docs: `docs/positioning.md` reworded first, `docs/deploying.md` and `docs/setup.md` (the two env vars), `docs/local-dev.md`, `docs/data-model.md`, `docs/api.md`, `.claude/rules/invoicing.md`, `README.md`; the comment in `invoice-detail.tsx`
- [ ] T012 Verify: doc drift, `pnpm verify:static`, `TT=tt_784 pnpm db:setup && TT=tt_784 pnpm verify:db`, seen in local Stint and Mailpit
