# Implementation Plan: Email me when an invoice is due or overdue

**Branch**: `invoice-reminders` | **Date**: 2026-11-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/021-invoice-reminders/spec.md`

## Summary

Vercel's cron calls `GET /api/v1/cron/reminders` once a day with
`CRON_SECRET`. The route reads every account with reminders on
(`reminder_recipients()`), loads each one's scheduled clients, unbilled
entries and open invoices, and asks `@stint/core` for the inbox's `due` and
`overdue` items (`unbilledDue()`, `buildOverdueInvoices()`, unchanged).
`invoiceReminders()`, new in core, keeps those that appeared within 3 days
and writes each email's words. Each is claimed in `private.reminders_sent`
(`claim_reminder()`) before it is sent, through Resend's HTTP API in
production and Mailpit locally. A setting, `user_settings.invoice_reminders`, turns them off.

## Technical Context

**Language/Version**: TypeScript, Next.js route handlers, React 19

**Primary Dependencies**: none new. Resend and Mailpit are called with `fetch`.

**Storage**: Supabase Postgres: one column on `user_settings`, one table in `private`, three functions

**Testing**: `packages/core/test/reminders.test.ts` (the 3-day window, the words); `apps/web/test/invoices.test.ts`, beside the inbox's `due` tests (the secret, each item sent once, off sends none, the daily limit, a failed send released); `settings-page.stories.tsx` (the checkbox saves). `private.reminders_sent` is no user's to read, so it has no RLS case, as the sign-in throttle has none.

**Target Platform**: The server and the web's Settings. macOS and the phone ignore the new setting.

**Constraints**: No new fixed cost; at most 50 reminders in 24 hours

## Constitution Check

| Principle (`.specify/memory/constitution.md`) | Applies | How the design meets it |
| --- | --- | --- |
| I. Never silently modifies user data | Yes | The job writes only its own `private.reminders_sent` rows. |
| II. Logic written twice has a parity test | No | Due and overdue are the inbox's own core functions, called again. |
| III. Every client through `/api/v1` | Yes | The setting saves through `PATCH /settings`; the job is a route. |
| IV. `packages/core` does no I/O | Yes | `invoiceReminders()` and `periodName()` take values. The route reads and sends. |
| V. Tests first where a regression is silent | Yes | Core, route and a story, as above. |
| VI. Every press answers in the same frame | Yes | The checkbox saves through the section's autosave, like its neighbors. |
| VII. A feature names what it removes | Yes | Nothing: no state or path reminds anyone today. The comment in `invoice-detail.tsx` that says the app sends no mail is reworded. |

## Source Code (repository root)

```text
supabase/migrations/<ts>_invoice_reminders.sql    column, table, functions
packages/core/src/reminders.ts                   invoiceReminders()
packages/core/src/billing-period.ts              periodName(), moved from invoice-bits.tsx
packages/schema/src/settings.ts                  Settings.invoiceReminders
apps/web/src/lib/rows.ts                         the column in settings
apps/web/src/lib/mail.ts                         Resend, or Mailpit locally
apps/web/src/lib/reminders.ts                    the per-account reads, the claim and the send
apps/web/src/lib/reminder-email.ts               the email's text and HTML
apps/web/src/app/api/v1/cron/reminders/route.ts
apps/web/vercel.json                             the cron
apps/web/src/components/settings-form.tsx        the checkbox
apps/web/src/mocks/db.ts                         the default
docs/positioning.md, docs/deploying.md, docs/setup.md, docs/local-dev.md, docs/data-model.md, docs/api.md
```
