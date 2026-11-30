# Research: Email me when an invoice is due or overdue

## The scheduler

- **Decision**: Vercel cron, `0 14 * * *` in `apps/web/vercel.json`.
- **Rationale**: Hobby includes daily cron jobs at no cost, and Pro keeps them. It runs on the production deployment only, so previews never email, and it sends `Authorization: Bearer $CRON_SECRET`, one env var on Vercel. 14:00 UTC is morning across the US.
- **Alternatives**: a GitHub Actions schedule is also free, but needs the secret in GitHub and Vercel and can be delayed under load.

## Sending

- **Decision**: Resend's HTTP API with `RESEND_API_KEY`, from `Stint <reminders@runstint.com>`, carrying an `Idempotency-Key`. With no key, Mailpit's send API at `MAILPIT_URL` (local dev); with neither, the send throws and the claim is released.
- **Rationale**: Resend already sends sign-in mail for `runstint.com`, so the domain is verified. `fetch` needs no new package. Mailpit is what local dev already reads sign-in mail in.
- **Alternatives**: SMTP through a mail library would add a dependency for one call.

## Reading across accounts

- **Decision**: the service client, with every query filtered by `user_id`, and `reminder_recipients()`, `security definer`, executable only by `service_role`, for the accounts with reminders on and their sign-in addresses.
- **Rationale**: there is no user session in a cron call. Sign-in addresses live in `auth.users`, which PostgREST doesn't expose.

## Once only

- **Decision**: `reminders_sent`, keyed `(user_id, kind, ref)`. Claimed with insert-or-skip before sending; deleted if the send throws.
- **Rationale**: a second run, or a retried one, finds the claim. The `ref` is the invoice id, or the client id and period start, so the next period is a new item.

## The window

- **Decision**: an item counts for 3 days after it appears.
- **Rationale**: covers a missed run without mailing a backlog when this ships.
