# Set up the Supabase project

The hosted project, from creation to the first sign-up. Every step was
verified by applying the migrations to a clean Postgres and confirming a new
user gets default settings.

## 1. Create the project

At [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**.

- **Region:** near you, not near your clients — you are the only one hitting
  it interactively.
- **Database password:** generate and store it. The app authenticates as a
  user, not as Postgres, so only the connection string and `psql` need it.
- **Tier:** free. It **pauses after 7 days of inactivity**, and the first
  request after that wakes it with a delay.

**Anything you switch on in the dashboard gets recorded here**, because it is
invisible from a checkout and CI can't reproduce it. A setting missing from
this list breaks tooling that reads the schema: `verify:schema` failed a
release on the RLS event trigger before it was listed.

- **"Automatically expose new tables" — OFF.** `00000000000004_api_grants.sql`
  grants tables explicitly, so a table holding bank details isn't reachable
  the moment it's created.
- **Auto-enable RLS on new tables — ON.** This installs an `rls_auto_enable`
  event trigger in `public`, a backstop only: every table still declares its
  own RLS and policy in its migration (`docs/data-model.md`).
- **Authentication → Sign In / Providers → Allow new users to sign up — ON**
  (section 7).

## 2. Apply the migrations

Supabase provides the `auth` schema, `auth.users`, and `auth.uid()`, which the
migrations assume.

The connection string is under **Project Settings → Database → Connection
string → Session pooler**, with your database password swapped in:

```
postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
```

| Connection | Port | Migrations |
| --- | --- | --- |
| Session pooler, `pooler.supabase.com`, user `postgres.<ref>` | 5432 | Run, since Session mode supports DDL |
| Transaction pooler | 6543 | Fail, since Transaction mode has no DDL |
| Direct, `db.<ref>.supabase.co` | 5432 | Fail in CI with `ENETUNREACH`: it's IPv6-only and GitHub runners aren't, though it may work locally |

This string is a **secret**: full database access, bypassing RLS. It lives in
one place, the release gate's `PRODUCTION_DB_URL` (`docs/deploying.md`), and
reaches the two scripts below only as a shell variable, never a file.

With it in `DB` for this shell only:

```bash
pnpm migrate --url "$DB" --dry-run   # show what would run
pnpm migrate --url "$DB" --rehearse  # run it, then roll it back
pnpm migrate --url "$DB"             # apply it
```

Each file runs in its own transaction, so a failure rolls back whole.
`schema_migrations` records applied versions, so re-running is a no-op and a
later migration applies alone.

## 3. Verify the schema

```bash
pnpm verify:schema --url "$DB"
```

It checks what nothing else would: every expected table exists with **RLS
on** and at least one policy, the one-running-timer index is partial, and a
new user gets a settings row. Use the database only once it exits zero: the
publishable key is public, so RLS is the only thing between one user's rows
and everyone else's.

## 4. Point the app at it

Dashboard → **Project Settings** → **API**. Copy the **Project URL** and the
**publishable** key (`sb_publishable_…`) into the Vercel project's
environment variables (`docs/deploying.md`) and `apps/macos/bundle.sh`:

```
NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

The publishable key is **meant to be public**: it ships in the browser
bundle, and RLS protects the data. A **secret** key (`sb_secret_…`) bypasses
RLS, so it lives only in the sensitive Vercel variable `SUPABASE_SECRET_KEY`
(`docs/deploying.md` §2).

Each sign-in email's link returns to the origin that asked for it
(`signInLanding()` in `apps/web/src/lib/sign-in-link.ts`), so that origin
must be on the project's allowlist. Supabase swaps a refused one for the Site
URL, which has no query for the email to add the token to, so the link
arrives malformed. `docs/deploying.md` §4 sets the allowlist.

## 5. Email

Supabase's default sender is capped at a few messages an hour and its
template can't be edited, so production sends sign-in mail through
Resend's free tier (100 a day) as `Stint <signin@runstint.com>`.

1. **Resend → Domains**: add `runstint.com` in `us-east-1`, put its DKIM,
   `send` MX and `send` SPF records in Cloudflare DNS, and verify. `_dmarc`
   holds `v=DMARC1; p=none;`.
2. **Resend → API Keys**: a key with sending access to `runstint.com` only.
   The same key is Vercel's `RESEND_API_KEY`, which sends invoice reminders
   as `reminders@runstint.com` (`docs/deploying.md`). They stay at or under
   50 a day, so sign-in keeps the rest.
3. **Supabase → Authentication → Emails → SMTP Settings**: host
   `smtp.resend.com`, port `465`, user `resend`, the API key as password,
   sender `signin@runstint.com`, name `Stint`.
4. **Authentication → Emails → Magic Link** and **Confirm signup**: subject
   `Sign in to Stint`, body `supabase/templates/magic_link.html`, in both.
   Confirm email is on, so a first sign-in sends Confirm signup instead of
   Magic Link.
5. **Authentication → Sign In / Providers → Email**: **Email OTP Length** `6`.
   A hosted project can default to 8, and the template and the panel show
   and take six digits, so a longer code is truncated and always rejected.
   **Email OTP Expiration** `86400`, because the sign-in errors say codes
   expire after 24 hours.

The dashboard holds its own copies of the template, because `config.toml`
points GoTrue at a local path a hosted project can't read. An edit to the
file changes local only, until it's pasted into both again. Keep the link's
`{{ .RedirectTo }}&token_hash={{ .TokenHash }}`: the app verifies the token
hash itself, where `{{ .ConfirmationURL }}` signs in only the browser that
asked for the link. Keep both `{{ slice .Token }}` calls too, because GoTrue
mints a code for every magic link, and those calls show it, so the menu bar
app's panel has a code to take.

## 6. Connected apps

Claude connects through Supabase Auth's OAuth 2.1 server, which
`config.toml` turns on for local only. On each hosted project (production
and `stint-test`):

1. **Authentication → OAuth Server**: on, **Authorization Path**
   `/oauth/consent`, **Allow Dynamic OAuth Apps** on.
2. **Settings → JWT Keys**: the current key is asymmetric (ES256), so
   Claude can verify tokens against the published keys.

The approval page is at the **Site URL**, so a preview tested against
`stint-test` needs that Site URL pointed at it.

## 7. Open sign-up, with no CAPTCHA

Anyone who enters an email on the sign-in form gets an account, so anyone
could make Stint send mail. Nothing stands in front of it yet: a CAPTCHA
locked out people whose network blocks the challenge, and no abuse has
shown up. The macOS and phone apps ask `/api/v1/auth/code` for a code,
which mails only an existing account and allows five codes an hour per
client address (`docs/api.md`, Sign-in).

1. **Authentication → Sign In / Providers → Allow new users to sign up — ON.**
2. **Authentication → Attack Protection → CAPTCHA protection — OFF.**

If abuse starts, Supabase supports Cloudflare Turnstile on GoTrue's `/otp`.
The web form then has to send the widget's token as `captchaToken`, as it
did in #725; `/api/v1/auth/code` already asks with the secret key, which
gets past it. Ship the form first, then turn it on in
Supabase, or web sign-in breaks.

Local and CI run the same way (`supabase/config.toml`).
