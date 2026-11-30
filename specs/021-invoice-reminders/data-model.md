# Data model: Email me when an invoice is due or overdue

- **`user_settings.invoice_reminders`** `boolean not null default true`. `invoiceReminders` in `Settings`.
- **`reminders_sent`**: `user_id` (cascades with the account), `kind` (`due` or `overdue`), `ref` (the invoice id, or `<client id>:<period start>`), `sent_at`. Primary key `(user_id, kind, ref)`. RLS: a user reads their own rows; only `service_role` writes. Fenced from connected apps.
- **`reminder_recipients()`**: `(user_id, email)` for every account with reminders on. `security definer`; only `service_role` may run it.
