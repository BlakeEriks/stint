# Data model: Email me when an invoice is due or overdue

- **`user_settings.invoice_reminders`** `boolean not null default true`. `invoiceReminders` in `Settings`.
- **`private.reminders_sent`**: `user_id` (cascades with the account), `kind` (`due` or `overdue`), `ref` (the invoice id, or `<client id>:<period start>`), `sent_at`. Primary key `(user_id, kind, ref)`. In `private`, as the sign-in throttle is: RLS on, no policy, no grant; no user reads it.
- **`reminder_recipients()`**: `(user_id, email)` for every account with reminders on.
- **`claim_reminder(user, kind, ref, limit)`**: `claimed`, `sent` or `limit`. **`release_reminder(user, kind, ref)`** gives a claim back.
- All three are `security definer`; only `service_role` may run them.
