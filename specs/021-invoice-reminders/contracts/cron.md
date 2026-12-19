# Contract: `GET /api/v1/cron/reminders`

- **Caller**: Vercel cron, daily, with `Authorization: Bearer $CRON_SECRET`.
- **401** `UNAUTHORIZED` when the header doesn't match, or `CRON_SECRET` is unset.
- **200** `{ "sent": <n> }`, the reminders sent this run.
- `PATCH /settings` and `GET /settings` gain `invoiceReminders: boolean`.
