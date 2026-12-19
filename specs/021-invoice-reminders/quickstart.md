# Quickstart: Email me when an invoice is due or overdue

1. Seed `builder@localhost.test`, then start `pnpm dev` with `CRON_SECRET=dev`.
2. `curl -H 'Authorization: Bearer dev' localhost:<port>/api/v1/cron/reminders`: Mailpit (`:54324`) holds one email per fresh due or overdue item; a second call sends none.
3. Settings → Inbox: uncheck the reminder box; the next call sends none.
4. Tests: `packages/core/test`, `TT=tt_784 pnpm db:setup && TT=tt_784 pnpm verify:db`, the Settings stories.
