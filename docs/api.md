# API contract — `/api/v1/*`

Every client (web and the macOS app) uses these endpoints, and an endpoint
not built yet is marked `(not implemented)`. Auth is a Supabase JWT as
`Authorization: Bearer <token>`, on every endpoint except `/health`,
`/auth/code`, the Stripe webhook, which Stripe's signature authenticates
instead, and [`/cron/reminders`](#reminders), which the cron's secret does. A connected app's token (one carrying `client_id`, see
[`/api/mcp`](#apimcp)) is `401` everywhere here; it reaches only the MCP
tools. Request/response shapes are defined in
`packages/schema/src/`, one file per resource — that is the source of truth, and every
route parses its request against it; this document is the map.

Every handler has a test against real Postgres (`.claude/rules/testing.md`).
`/connected-apps` needs a real Auth server, so `apps/web/test/auth.test.ts`
covers it.

## Timer

The timer is **server-authoritative**. These are the only endpoints whose
behavior depends on global state.

| Method | Path | Notes |
|---|---|---|
| `POST` | `/timer/start` | `{ id?, projectId?, taskName?, startedAt?, isBillable? }` — `taskName` defaults to `''`, since a timer started in a hurry can be named later. Returns `201`. **`409 TIMER_ALREADY_RUNNING`** if one is running, with the running entry in `details.running` so the client can display it rather than just reporting a conflict. `startedAt` allows backdating a forgotten start. **`isBillable` omitted takes the project's billable default**, and is billable with no project. `?include` returns `{ entry, included }` instead of the entry ([Including what a write changed](#including-what-a-write-changed)). |
| `POST` | `/timer/stop` | `{ endedAt? }`, defaults to server `now()`. Returns `{ entry, currency, unbilled }`, `unbilled` being `/stats`'s, counted after the stop, so a client shows the new total without a second request; `?include` adds `included` ([Including what a write changed](#including-what-a-write-changed)). `409 NO_TIMER_RUNNING` if none; `422 VALIDATION_FAILED` if a backdated `endedAt` is at or before `startedAt`. |
| `GET` | `/timer/current` | `{ entry, serverTime }`. |
| `PATCH` | `/timer/current` | Edit task name / project mid-run. `409 NO_TIMER_RUNNING` if none; `409 ENTRY_LOCKED` if billed. |

`serverTime` is returned so clients can correct for clock skew rather than
trusting the device clock.

Each of these that changes the running timer (a start, a stop, an edit
mid-run) pushes the user's phones once it has answered ([Push
devices](#push-devices)), as do `PATCH /entries/:id` when the entry is
running or the edit sets `endedAt`, `DELETE /entries/:id` of the running
entry, and `POST /entries/task-names/rename` when it renames the running
entry.

### Including what a write changed

`?include=summary,stats&tz=<IANA zone>` on `POST /timer/start`,
`POST /timer/stop` and `PATCH /entries/:id` returns those reads beside the
record, taken after the write in the same request, each in its own `GET`'s
shape: `{ entry, included: { summary, stats } }`. A client asks for what it
shows, so its figures settle with the answer rather than a refetch later.
Start and `PATCH` return the bare entry without it; stop adds `included` to
its own shape. An unknown name is `422 VALIDATION_FAILED`, before anything is
written.

## Entries

| Method | Path | Notes |
|---|---|---|
| `GET` | `/entries` | `?from&to&projectId&clientId&limit` (1–500, default 200), newest first. **`projectId=none`** returns entries with no project, the ones the inbox surfaces. A running entry's `durationSeconds` is its length at the response, not null; `endedAt: null` is what marks it running. |
| `GET` | `/entries/:id` | |
| `POST` | `/entries` | Manual entry. `id` is client-supplied (UUIDv7) so a retry is idempotent. Always complete — `endedAt` required, and `422 VALIDATION_FAILED` if it is at or before `startedAt`. **`isBillable` omitted takes the project's billable default**, and is billable with no project. |
| `PATCH` | `/entries/:id` | **`409 ENTRY_LOCKED`** for a change to an entry billed on a non-draft invoice, except its `taskName`, and **`409 ENTRY_ALREADY_INVOICED`** for `invoicedElsewhere: true` on an entry on an invoice (`409 TIMER_ALREADY_RUNNING` on a running one). Returns `409 TIMER_ALREADY_RUNNING` if clearing `endedAt` would reopen this entry while another timer runs, and `422 VALIDATION_FAILED` if the patch would leave `endedAt` at or before `startedAt`. A `startedAt` outside the period of the draft holding the entry lets go of it ([`draft_id`](data-model.md#time_entries)). `?include` returns `{ entry, included }` instead of the entry ([Including what a write changed](#including-what-a-write-changed)). |
| `DELETE` | `/entries/:id` | Same lock applies. |
| `POST` | `/entries/task-names/rename` | `{ from, to, projectId? }`; `422 VALIDATION_FAILED` if either name is blank. Renames every entry named `from`, matched **case-insensitively**, billed entries included, since the lock spares `taskName`. Returns `{ renamed }`, the count changed. An entry already named exactly `to` is not counted, so a retry returns `0`. **`projectId` filters here**, unlike on `GET /entries/task-names`, where it ranks. Backed by the `rename_task_name` SQL function. |

## Import

A Toggl Track detailed-report CSV, as `multipart/form-data`: `file`, and
`timeZone` (IANA) — the zone the export's wall-clock times are in, which is
the exporting account's and not necessarily the caller's. Optional: `allBillable=true` imports every row billable (Toggl's
free plan marks all of them not billable); `clients`, JSON keyed by the
client's name as matched (trimmed, lower case) —
`{ invoicedThrough?, hourlyRate?, color? }`, where `invoicedThrough`
(`YYYY-MM-DD`) marks that client's rows starting on or before it as invoiced
elsewhere, and `hourlyRate` and `color` apply only to a client the import
creates; and `excluded`, a JSON list of source row ids left out of the
import, honored only for a row listed as overlapping.

| Method | Path | Notes |
|---|---|---|
| `POST` | `/imports/preview` | Every row the file would write and why any would not, the clients its work lands in, and every overlap past the grace period, longest first. Writes nothing. |
| `POST` | `/imports/confirm` | Writes what the same file previews as, re-deriving it server-side rather than trusting a preview sent back. Returns `{ written, alreadyImported, unrated, overlapping, excluded, invoicedElsewhere }`. |

Each entry's id is derived from the user and the row's own content, so a
retry or the same file twice lands on rows already written and adds nothing.
Imported entries carry no `rateOverride`: they resolve through the rate chain
like any other. A row with no end time is never written. Both return **`422
IMPORT_FILE_UNRECOGNIZED`** for a file that is not a Toggl export,
or one with an unreadable row, before anything is written.

## Views

| Method | Path | Notes |
|---|---|---|
| `GET` | `/summary` | **The menu bar endpoint.** Returns `{ running, todaySeconds, weekSeconds, serverTime }` in one call, so the Mac app can toggle between "current timer" and "today's total" without a second request. A write can return it too ([Including what a write changed](#including-what-a-write-changed)). |
| `GET` | `/calendar` | `?from&to` (**both required**) `&tz`. Returns `{ days: [{ date, totalSeconds, entries }] }` for every entry that overlaps the range, running ones included. An entry that crosses local midnight is listed under each day it touches, so one id can appear on several days, and each day's `totalSeconds` counts only its own part. A running entry adds nothing to `totalSeconds`; a client measures it to now. `400 INVALID_PERIOD` if `to < from`. |
| `GET` | `/stats` | `?tz` — the home screen cards **and the dock's inbox** in one call. One request because they render together, and a set that pops in piecemeal reads as broken. Fields and their rules are below. A write can return it too ([Including what a write changed](#including-what-a-write-changed)). |
| `GET` | `/entries/task-names` | `?projectId&limit` (1–1000, default 8). Returns `{ taskNames: [{ taskName, projectId, lastUsedAt }] }` — names the user has typed before, for suggesting one rather than retyping it. One row per name **case-insensitively**, keeping the most recent spelling, since offering both is offering the user their own typo; the empty name is excluded, so a timer started in a hurry never becomes a suggestion. **`projectId` ranks, it does not filter** — names used with that project come first and every other name still follows, so there is no `none` literal as there is on `/entries`: "no project" and "no preference" are one request. Omitting it ranks by recency alone. Ranking is the server's and clients must not re-sort it; filtering as the user types is theirs. Backed by the `recent_task_names` SQL function. |

### `/stats` fields

`currency`, `hasEntries`, `unbilled`, `earnedToday`, `week`, `month`, `collected`,
`awaitingPayment`, `openInvoiceCount` and `attention`. The rollups behind
them, and the window each one runs, are in `docs/data-model.md`; what the
screen does with them is `Screens/Home` in Storybook.

`hasEntries` is whether the account holds any entry, running or invoiced, whatever its date.

**Three figures are three stages of one pipeline, and no two may be summed** —
any pair double-counts the same hours. `unbilled` is work done and not
invoiced — here or, for an entry marked `invoiced_elsewhere`, anywhere — `awaitingPayment` is invoiced and not collected, `collected` is
money that arrived. `openInvoiceCount` is how many invoices make up the
second.

**Only invoices in the response's `currency` count, and only its work counts
toward `unbilled.total`**, since the screen prints one currency beside the
figure and a euro added in would be reported as a dollar. `unbilled.mixed` is
true when work in another currency was left out of `unbilled.total`.
`collected.daysSincePaid` is whole calendar days in `tz` from the
latest `paid_at` in that same currency, and **null** when nothing in it has
ever been paid or that `paid_at` is in the future.

**`earnedToday` is work done today at its resolved rate**, bucketed by the
entry's own date in `tz` — a property of the data, so it reads the same on
every device. Unrated work earns nothing it can name, so it can understate a
day whose rate chain resolves to null.

**A running timer counts up to the response** in `earnedToday`, `unbilled`,
`week` and `month`, priced as it would bill if stopped then, so stopping it
moves no figure. It still never reaches an invoice (see Invoices).

**Rows are capped and the remainder is reported, never dropped.** `unbilled`
carries 5 rows plus a `moreClients` count. The total still covers every
client in `currency`.

**`month` is the screen's subject and needs no target.** `month.earned` is
the month so far; `month.projected` carries its trailing rate to the last
business day, and is **null until three business days have elapsed** —
earned-so-far over one elapsed day multiplied by the month is a figure that
swings by thousands on the second day, so it is withheld rather than guessed
at. `monthlyTarget` is a setting this field does not read.

`month.series` steps on business days **only** and carries one point per
business day of the month: the cumulative `actual`, **null past today**,
because a line held level to month end reads as a month that stopped working.
Weekend work is carried onto the next business day's point, so the last
non-null `actual` always equals `month.earned` — the hero figure is the
line's own last point, never a separate sum, since the projection
extrapolates that series. `month.projection` is the dashed leg from today to
month end, `{ from, to }`, and null whenever `projected` is.

Earned counts work **done**, bucketed by the entry's date and never the
invoice's `issue_date`; voiding an invoice releases its entries.

**`month.byClient` is the month's money per client** — the strip beneath the
climb, `{ clientId, clientName, amount }` ordered by amount descending, with
`clientId` null for internal work. A project under a sub-client counts
under the sub-client: `clientId` and `clientName` are its own. It is **money, where the week's bars are
seconds**: the month's subject is Earned, so its split divides what was
earned. `amount` sums invoiced and unbilled, because the split is by client
and not by billing state — a client's band must not shrink the day its
invoice goes out. A client whose month resolved no rate is absent, having
earned nothing to give a band a width. One `revenue_by_client` call over the
month, never `resolve_entry_rate` per client.

**`week` is seven days, oldest first, from the user's own `weekStartsOn`** —
always seven, so a day with no work is a zero column rather than an absent
one. Each carries `seconds`, `amount` and `byClient`. `byClient` splits the
day's billable seconds by client id, or the sub-client's for a project
under one, with `''` for work with no client; each
session counts whole on the day it started, and a running one to `now`, so
the parts add up to `seconds` (within a second while a timer runs). `seconds`
and `amount` **do not share a filter**: `seconds` counts all billable worked time including work whose rate
chain resolves to null, because that time was worked and it sets the bar's
height; `amount` excludes it and is **null** on a day that resolves no rate,
so the bar prints no figure rather than `$0`. A rate of exactly `0` is a real
rate — it counts in `seconds` and contributes `0.00`. The week runs its own
window over `revenue_by_day`, since a week can straddle two months and the
month's rows stop at the boundary.

**`attention` is derived per request** from stored facts, with grace periods:
an invoice is overdue at `due_date` + 7 days, a draft stale 7 days after
its period ends. A stale draft's `refuses` (`{ download, send }`) says which of its PDF and
Mark sent would refuse it now, and the Inbox offers only the others; its `entryCount` is how many entries Mark sent locks, which the Inbox's dialog names. The one row whose condition never clears on its own is gated by a
stored answer instead — `duration_ok` on an entry of unusual length — so it
cannot return every day once answered. `unprojected` is one row per entry,
oldest first; `strangeDurations` one per stopped entry of implausible length;
`lateEntries` one per unbilled billable entry dated, in that invoice's zone
(else `tz`), inside a sent or paid invoice's period for its client, naming
that invoice;
`unbilledDue` one per active client with a billing schedule whose most
recent ended period holds billable work, overlaps no sent or paid invoice,
and lies inside no draft's period (a draft offers only its own period's work),
with the `amount` that work bills, grouped as the client's last
invoice was (summary with none), in the client's `currency` (work with no
rate counts as nothing), dated in the account's `billingTimeZone`
(else `tz`) as its invoice would be, and the period as
`periodStart`..`periodEnd`. No entry is in both it and `lateEntries`.
The long threshold defaults to 12 hours, which is how a timer left running
overnight reaches the inbox; the short one defaults to null. `overlaps` is one
per pair of entries sharing a minute or more (`MIN_OVERLAP_SECONDS` in
`@stint/core`) where at least one is unbilled, except non-billable work
against billed time, which bills nothing twice. It names the unbilled entry,
the later-starting one when both are, and `otherInvoiceNumber` when the other
is on an invoice; it clears when either is edited apart. `noDefaultRate` is
true while the user has no default hourly rate, and the Inbox asks for one.
`paymentTermsToCheck` is old free-text terms the move to days couldn't
read, or null; the Inbox quotes it until a `PATCH /settings` carries
`paymentTermsDays`.

## Clients / projects / settings

Standard CRUD: `GET|POST /clients`, `GET|PATCH|DELETE /clients/:id`, same for
`/projects` and `/payment-profiles`. `GET|PATCH /settings`; its
`invoiceReminders` turns reminder emails on or off (`/cron/reminders`).

`GET /account` counts what deleting it would remove — `{ entries, clients,
projects, invoices }`, archived rows included. `DELETE /account` removes the
caller and every row they own in one transaction, issued invoices included,
and returns `204`; a failure removes nothing. A live Stripe subscription is
canceled first, and if Stripe refuses, nothing is deleted. The caller's token still
verifies until it expires, so a client signs out locally after the `204`.

`POST` on all three accepts an optional client-supplied `id` (UUIDv7); a
duplicate-key insert returns the existing row with `200` rather than an error,
so a retried request is idempotent. A fresh create returns `201`.

**`clientId` on a project is optional and nullable**, so a body carrying only
a name creates internal work — which is how unbillable time is modeled, and
the one shape a caller is most likely to send.

Deletion is **archival** (`archivedAt`), never destructive — historical
invoices reference these rows. `DELETE` returns `204`.

**A client carries its `subClients`**, archived ones included, in name order.
`POST /clients/:id/sub-clients` adds one (`name`, and optional `hourlyRate`
and `color`); `PATCH /sub-clients/:id` edits it or sets `archived`, and
`DELETE /sub-clients/:id` archives it. A sub-client never moves to another
client. A project's `subClientId` places it under one of its `clientId`'s
sub-clients, and any other is refused with `422`; a `PATCH` that changes
`clientId` and sends no `subClientId` clears it. `GET /projects` leaves out
the projects of an archived sub-client, as it does an archived client's.

**Filters, all optional:**

| Param | On | Effect |
|---|---|---|
| `includeArchived=true` | clients, projects, payment-profiles | Return archived rows too. Without it they are hidden, and so is a project whose client is archived. |
| `withScale=true` | clients | Adds `projectCount` and `unbilledAmount` per client. `unbilledAmount` counts a running timer's session so far, as `/stats`' `unbilled` does. |
| `clientId=` | projects | Only that client's projects. |

**`archived` is a PATCH field, and it is the only way back.** `archived: true`
sets `archivedAt`; `archived: false` clears it. Un-archiving exists and has no
other route.

`isDefault` on a payment profile is likewise set through `POST`/`PATCH` — the
first profile a user creates becomes the default automatically, and the
database enforces one per user. On `PATCH` it is **optional with no default**,
so editing any other field leaves the current default alone; a create without
it means `false`.

**A user with any live profile always has a default.** `isDefault: false` on
the last one is answered with the unchanged profile, and archiving the default
promotes the next profile by name.

`nextInvoiceNumber` can be set through `PATCH /settings` to anything past
the highest number an invoice holds, drafts included, up to
`NEXT_INVOICE_NUMBER_MAX` (999999). So an account can start past invoices
sent before Stint and take a raise back. A value outside that range is a
`422` whose `details` are
`{ field: 'nextInvoiceNumber', current }`,
and nothing else in the patch is written. Every other field of `Settings` is
settable too, including the `minEntrySeconds` /
`maxEntryHours` thresholds that drive the inbox's strange-duration row, and
`monthlyTarget` / `monthlyTargetUnit`, which must be set or cleared together.
`monthlyTarget` is **positive or null** — `0` is a `422`, since a zero target
is a cleared one said a second way. The pairing's Zod `422` fires only when
**both** keys are in the same patch; a single-field patch that breaks it
reaches the database constraint, which is mapped to the same `422`.

A client carries `paymentProfileId` on `POST` and `PATCH` — every field of
`Client` is writable except `id`, `archivedAt` and `subClients`, which are
written through the sub-client routes.

`billingSchedule` is one value, so the period and its anchor change together:
`null`, `{ period: 'semimonthly' | 'monthly' }`, or
`{ period: 'weekly' | 'biweekly', anchor }`. Omitted on a `PATCH`, it stays; a weekly schedule
without an anchor, or an anchor on a calendar period, is `422`.

`paymentTermsDays` is whole days from issue to due, 0 to 365: required in
settings (default 30), and nullable on a client, where null uses the
user's. Anything else is `422`.

`billingTimeZone`, on settings, is the IANA zone invoices read their period,
issue date and due date in; null uses the device's `tz`. Anything but an IANA
zone is `422`.

**Money is cents.** Every rate and amount is validated as a non-negative
multiple of `0.01`, so `10.005` is a `422` rather than a silently rounded
rate. `0` is a real rate, distinct from `null`, which falls back to the next level.

## Invoicing

| Method | Path | Notes |
|---|---|---|
| `GET` | `/invoices` | `?clientId&status&limit` (1–200, default 50), newest first — ordered by invoice sequence, not issue date. A draft's totals and dates are priced from the work it holds now, without writing. |
| `POST` | `/invoices/preview` | **No side effects.** `{ clientId, periodStart, periodEnd, groupingMode?, summaryText?, summaryTexts?, tz?, manualLines?, excludedExpenseIds?, draftId? }`, where `summaryTexts` (`[{ rate, text }]`) gives a summary line its own text by the rate it prints and the rest print `summaryText`, where `draftId` names the draft being edited, so the work it holds counts as free to take; work another draft holds never does → `lineItems`, `subtotal`, `taxRate`, `taxAmount`, `expensesSubtotal`, `total`, `entryCount`, `unratedEntryIds`, `overlappingEntryIds` (entries to bill that share a minute or more with each other or with billed time), `earlierWork` (`{ entryCount, from, to }`: the client's billable, finished work that no invoice holds and no other draft does, dated after the end of its latest non-void invoice starting before `periodStart` and before `periodStart`, which New invoice offers to include; null when there is none, when the client has no such invoice, or when that invoice reaches `periodStart`. The edited draft is not that invoice, and what it holds counts as free), `heldWork` (`{ entryCount, drafts: [{ id, invoiceNumber, entryCount }] }`: the client's billable, finished, unbilled work in the period that drafts other than `draftId` hold, by draft in number order, which New invoice names; null when there is none), `schedules` (every supporting-detail table), plus `clientId`, `clientName`, `currency`, the echoed period and `groupingMode`. `400 INVALID_PERIOD` if `periodEnd < periodStart`; `422 VALIDATION_FAILED` if `tz` is not an IANA zone. |
| `POST` | `/invoices` | Creates a draft, in one transaction: allocates the number, stores what the user chose and its charges, and freezes **payment details** and the From and Bill to blocks (`business`, `billTo`) from settings and the client as they are now. It holds the entries and one-off expenses it built, so no other draft takes them, and bills none until it is sent; its lines are priced from them on every read. Keeps the client's `paymentTermsDays`, else the user's, as its terms. Also accepts `dueDate` (absent, the terms from the day it is sent; before today in its zone, `422 VALIDATION_FAILED` with `{ field: 'dueDate' }`), `notes`, `tz`, `reference` (the PO, contract or SOW, at most 200 characters; blank is none), and `schedules` (`project | week | date`, without the one the grouping prints: `project` by project, `date` by day), which freezes those tables as `supportingDetail`. `paymentProfileId` picks the payment details to freeze; absent, the client's profile, else the default. Returns the `Invoice` plus `lineItems` and `entryCount`. A draft with nothing to bill is created; sending it is refused. `400 NO_RATE_CONFIGURED` if any entry has no resolvable rate; `422 VALIDATION_FAILED` for `summary` with an empty `summaryText` or a `summaryTexts` entry with a blank `text`, a `schedules` table the grouping prints, or a `paymentProfileId` archived or not found; `422 VALIDATION_FAILED` on an invalid `tz`, or while settings have no business name or email, before anything is written. |
| `GET` | `/invoices/:id` | Invoice, with its frozen `business` and `billTo`, and `template`: null for a draft, frozen once sent; + its line items, and `canDownload`: whether the caller's plan opens the PDF below. A draft is priced from the work it holds, dated as if sent today, with the terms its dates make (`Net N`, or `Due on receipt`), and writes nothing; `unratedEntries` (`{ id, taskName, startedAt }`) names the billable entries no rate prices, which it leaves out. `dueBeforeIssue` (`{ download, send }`) says whether its typed due date is before the issue date a new PDF would print, today, and the one Mark sent would, its last PDF's. `refuses` (`{ download, send }`) is what the PDF and Mark sent refuse now, for either reason, and Mark sent for a draft with no lines. `choices` (`{ dueDate, excludedExpenseIds, manualLines }`) is what an edit opens with that the rest doesn't say: the due date typed, else null, the expenses left off, and the charges; null once issued. `entryCount` is how many entries Mark sent locks, and `newWork` (`{ entries, expenses, hours, amount }`) the billable work in its period it doesn't hold, which `POST /invoices/:id/work` adds; both null once issued, and `newWork` null when there is none. Returned **flat**, like every other detail route. These `lineItems` carry no `rateSource` or `entryIds`, which a preview or a generation returns. |
| `PATCH` | `/invoices/:id` | **Drafts only.** Edits a draft: the body is `POST /invoices`'s, checked as it is, and `clientId` must be the draft's (`422 VALIDATION_FAILED` with `{ field: 'clientId' }`). Keeps the number. `paymentProfileId` freezes those payment details; absent, the draft keeps its own. Saving is a build: the draft holds its period's work that no other draft holds, as the preview with `draftId` showed it, and lets go of what it held outside the period. Returns the `Invoice` plus `lineItems`. `409 INVOICE_STATUS_CHANGED` for an invoice that isn't a draft; `404` for one not found. |
| `POST` | `/invoices/:id/work` | **Drafts only.** Add to draft: holds the work `newWork` counts, all of it. Work another draft took meanwhile stays with it. `204`. `409 INVOICE_STATUS_CHANGED` for an invoice that isn't a draft; `404` for one not found. |
| `DELETE` | `/invoices/:id` | **Drafts only** — `422 VALIDATION_FAILED` otherwise. An issued invoice must be voided, so numbering stays gapless. Deleting a draft lets go of the work it held. |
| `GET` | `/invoices/:id/pdf` | A draft is priced first and the dates its render printed recorded, which Mark sent keeps; one with an unrated entry is `400 NO_RATE_CONFIGURED`, and one whose typed due date is before its issue date `422 VALIDATION_FAILED`. Streams `application/pdf` in the invoice's `template`, or for a draft the setting's, which its recorded render keeps, from the line items, `business`, `billTo` and payment details, then the frozen `supportingDetail` from page 2, in hours. Named for the number and the frozen business name, `INV-0004 Jane Doe.pdf`; `?download=1` for `attachment` rather than an inline preview. Both are the paid tier: `402 PAYMENT_REQUIRED` unless billing is not live, the caller pays, or the invoice was generated while they paid. Previewing and generating stay free. |
| `PATCH` | `/invoices/:id/status` | `{ status, sentAt?, paidAt? }`. Also how an invoice is marked sent: `send_draft` writes a draft's lines and totals as the work it holds stands, claims that work and lets go of the rest it held, dates it as its last PDF printed, else `issueDate` the send date in its zone and `dueDate` by its terms unless one was typed, freezes its `template` as its last PDF's, else the setting's, and sends it, in one transaction — `400 NO_RATE_CONFIGURED` if an entry has no rate, `422 VALIDATION_FAILED` if it has no lines, no zone (its own, the account's `billingTimeZone`, or `?tz`), or a typed due date before its issue date (`{ field: 'dueDate' }`), `409 ENTRY_ALREADY_INVOICED` if another invoice took one of its entries or expenses at the same moment. `422 VALIDATION_FAILED` on a transition the table below forbids, or if `paidAt` is later than now or earlier than the invoice's `sentAt`; `409 INVOICE_STATUS_CHANGED` if another request changed the status since this one read it. |

A draft is priced in the zone stored when it was generated. A draft without
one is read in the account's `billingTimeZone`, else `?tz`, else UTC. Sending it
refuses when the UTC fallback is all it has, and stores the zone it used. On `GET /invoices`, `GET /invoices/:id`, `/pdf`, `/status` and `POST
/invoices/:id/work`, an invalid `tz` is `422 VALIDATION_FAILED`.

**A draft holds its work.** Building one (`POST /invoices`, `PATCH
/invoices/:id`, `POST /invoices/:id/work`) holds its period's billable work
and one-off expenses that no other draft holds, so two drafts never show the
same work, and work logged later joins only when the owner adds it. Holding
is not billing: held work still reads as unbilled everywhere else. A draft
lets go of its work when it is deleted or sent, when an edit's build leaves
it out, when an entry moves to another client (it changes project, or its
project changes client), and when an entry's start moves outside its period
([data model](data-model.md#invoices--invoice_line_items)).

**Status transitions are constrained:** draft→sent/void, sent→paid/void,
paid→void. `void` is terminal, and setting a status to its current value is a
no-op rather than an error.
Nothing returns to draft — leaving `draft` is what locked the entries, and
reopening would let billed time change after the client saw it. Voiding
releases the entries and expenses for re-billing while the number stays on
record.

**Excluded from billing:** running timers (you cannot bill time still
accruing), non-billable entries, and entries already attached to an invoice.

**Expenses are billed from what is stored, never from the request.** An
invoice shows every recurring expense for its client, dated `periodEnd`, and
the unbilled one-offs it holds, an earlier month's included, less any in
`excludedExpenseIds`. Sending attaches the one-offs; a recurring
one bills again on the next invoice.
They follow the service lines as `unit: "expense"` lines carrying `spentOn`,
and `total` is `subtotal + taxAmount + expensesSubtotal`: tax never applies to
a reimbursement.

**Preview before generate is mandatory in the UI.** Generation is the step that
allocates a gapless number — it must never be a surprise.

**There is no send endpoint.** The PDF is downloaded and sent by the user from
their own address; `PATCH /status` records that it went out.
`docs/positioning.md` says why.

`grouping_mode` (`summary | entry | task | project | sub_client | day`)
controls whether the invoice lists every entry or sums them. `sub_client` is
one line per sub-client and rate, the client's own time last under its name. `summary` is one line per rate
carrying `summaryText`, or its own text from `summaryTexts` (`[{ rate, text
}]`), which the invoice keeps as `summaryText` and `summaryTexts`. All are
frozen onto the invoice.

## Expenses

A cost the client reimburses, billed by the next invoice for its client, or
by every one when `recurring`. The amount is in the client's currency.

| Method | Path | Notes |
|---|---|---|
| `GET` | `/expenses` | `?clientId&status` — `status` is `open` (default: recurring, unbilled, and on a sent invoice) or `unbilled` (recurring and unbilled). Recurring first, then oldest `spentOn`. Each expense carries `invoiceNumber` and `invoiceStatus` once billed, and `draftId` while a draft holds it. |
| `POST` | `/expenses` | `{ id, clientId, recurring?, spentOn?, description, amount }`. `spentOn` is required for a one-off and refused with `recurring: true`. `id` is a client-generated UUIDv7, so a retry returns the stored row with `200`. `amount` is greater than zero. |
| `PATCH` | `/expenses/:id` | Any field from `POST` but `id` and `clientId`. `recurring: true` clears `spentOn`; `false` needs one. **`409 EXPENSE_LOCKED`** once billed on a non-draft invoice; `422` to make a billed one recurring. |
| `DELETE` | `/expenses/:id` | Same lock. A recurring one can always go; invoices that billed it keep their line. |

## Export

| Method | Path | Notes |
|---|---|---|
| `GET` | `/exports/entries` | `?tz`. Every finished entry as a `text/csv` attachment, `stint-entries-<today in tz>.csv`, oldest first: local date and times, billed hours, client, sub-client, project, task, billable, the rate `resolveRate()` gives it now and its source, the amount an invoice would bill (empty for non-billable or unrated work), currency, and the billing invoice's number or `Invoiced elsewhere`. |
| `GET` | `/exports/invoices` | `?tz`. Every invoice, any status, as a `text/csv` attachment, newest issue date first, with its dates, totals, and client name (`billTo.name`). An issued invoice's are frozen, so renaming a client doesn't change its row; a draft's row has the work it holds as it stands now. Both files are UTF-8 with a BOM, CRLF, US dates (`MM/DD/YYYY`), and money as plain two-place decimals; a text cell a spreadsheet would run as a formula gets a leading `'`. |

## Feedback

| Method | Path | Notes |
|---|---|---|
| `POST` | `/feedback` | `{ id, message, screen, client, appVersion }` → `201 { id }`. `id` is a client-generated UUIDv7, so a retry returns `200`. `422` for a blank or overlong `message` (2,000 at most), a `screen` not starting with `/`, or a `client` other than `web` or `macos`. Feedback can't be read back or changed through the API. |

## Push devices

The phones told when the running timer changes. The push is an FCM data
message, `{ kind: 'timer' }`, high priority with collapse key `timer`: it
carries no timer, so the phone asks `/summary`. A send never delays or
fails the write that caused it; a 429, a 5xx or a network failure is retried
once, a token FCM calls `UNREGISTERED` is deleted, and any other failure goes
to Sentry. Without `FCM_SERVICE_ACCOUNT` nothing is sent.

The same change is broadcast to the user's signed-in browsers, through
Realtime's broadcast endpoint, on the private topic `user:<id>` with an
empty payload: the web app refetches `/summary`. A failed broadcast goes to
Sentry, and without `SUPABASE_SECRET_KEY` nothing is broadcast.

| Method | Path | Notes |
|---|---|---|
| `POST` | `/push-devices` | `{ token, platform }` → `204`, the same when already registered. `platform` is `android`; iPhone is #471. `422` for an empty token or one over 4,096 characters. |
| `DELETE` | `/push-devices` | `{ token }` → `204`, the same when it was never registered. `422` for an empty token or one over 4,096 characters. |

## Billing

One yearly subscription through Stripe (`docs/positioning.md` owns the
price). Until `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` and
`STRIPE_WEBHOOK_SECRET` are all set, `checkout`, `portal` and `sync` answer
`503 BILLING_UNAVAILABLE` and the webhook answers a plain-text `503`. Until
`BILLING_LIVE` is also `true` (beta), `GET /billing` answers `200` with
`available: false` and `checkout` and `portal` answer `503`; the webhook and
`sync` still mirror Stripe.

| Method | Path | Notes |
|---|---|---|
| `GET` | `/billing` | `{ available, plan, status, periodEnd, cancelAtPeriodEnd, paymentFailed }`. `plan` is `paid` while Stripe's status is `active`, `trialing` or `past_due` (`planOf()` in `@stint/core`). Read from the stored mirror, so it answers with Stripe unset or down; `available` says whether billing is live: false until `BILLING_LIVE` is `true`, even with the Stripe keys set. |
| `POST` | `/billing/checkout` | `{ url }` of a Stripe Checkout page for the yearly price, returning to `/settings?checkout={CHECKOUT_SESSION_ID}`. `409 ALREADY_SUBSCRIBED` if paid. |
| `POST` | `/billing/portal` | `{ url }` of the Stripe Customer Portal (cancel, resume, card, receipts). `409 NOT_SUBSCRIBED` with no Stripe customer. |
| `POST` | `/billing/sync` | `{ sessionId }` → the caller's `Billing`, after storing what Stripe says about that Checkout session now. `404 CHECKOUT_NOT_FOUND` for an unknown session or another user's. |
| `POST` | `/billing/webhook` | **No session**: called by Stripe and authenticated by the `stripe-signature` header against the raw body (`400` if missing or invalid). Each subscription event re-reads the customer from Stripe and stores that, so a duplicate or late event changes nothing. `500` on a failed sync, so Stripe retries. |

## Reminders

`GET /cron/reminders` takes **no session**: Vercel's cron calls it daily with
`Authorization: Bearer $CRON_SECRET`, and it answers `401` without it, or
while it is unset. It emails each account with `invoiceReminders` on about
its `due` and `overdue` inbox items that appeared in the last 3 days, once
each. All accounts together get at most 50 in 24 hours; the rest wait for
the next run. It returns `{ sent }`.

A send the mail service refuses, or one with no service set, makes the run
answer `500` once the other reminders have gone. That reminder is tried
again on the next run.

## Payment details

Bank details live on the **invoice PDF**, and the placement is not a user
preference — `.claude/rules/invoicing.md` has the reason.

`GET|POST /payment-profiles`, `GET|PATCH|DELETE /payment-profiles/:id`.

- A profile is a named bundle of whatever a payer needs; `docs/data-model.md`
  has the field order and which are additive.
- The first profile created becomes the default automatically, and there is
  **one default per user**.
- An invoice prints the profile picked on New invoice (`paymentProfileId` on
  `POST /invoices`); a pick that is archived or gone is `422`, never swapped
  for another. Without a pick, the client's profile (`paymentProfileId`),
  else the user's default; a dangling client reference falls back to the
  default rather than leaving an invoice with nothing.
- `POST` and `PATCH` strip everything but digits from `routingNumber` and
  store the 9 digits; a number that is not 9 digits passing the ABA checksum
  is `422 VALIDATION_FAILED` (`validateRoutingNumber()` in `@stint/core`).
- Deleting is archival, because clients and invoices reference profiles.

## Connected apps

Apps the user approved at `/oauth/consent`, such as Claude. Supabase Auth
holds them; these call its grants API with the caller's token.

| Method | Path | Notes |
|---|---|---|
| `GET` | `/connected-apps` | `{ apps: [{ clientId, name, grantedAt }] }` |
| `DELETE` | `/connected-apps/:clientId` | `204`. The app's tokens are refused from its next request. `404 ENTRY_NOT_FOUND` for an app the user hasn't approved. |

## `/api/mcp`

`/api/mcp`, outside `/api/v1`, is a stateless Streamable HTTP MCP server. It never pushes, so `GET`
answers `405` rather than opening a stream.
Supabase Auth's OAuth 2.1 server signs the client in, and
`/.well-known/oauth-protected-resource` names it. Connect with
`claude mcp add --transport http stint https://<domain>/api/mcp`, or add the
same address as a custom connector in claude.ai.

- No token, or one Auth refuses (`getUser()`, so a revoked app stops at
  once): `401` with `WWW-Authenticate: Bearer resource_metadata=…`.
- Each tool calls one route handler in-process with the caller's token, and
  answers with its JSON body. A refusal is the tool's error,
  `<code>: <message>`.

| Tool | Route |
|---|---|
| `list_projects` | `GET /projects` |
| `rename_project` | `PATCH /projects/:id` with `name` |
| `list_task_names` | `GET /entries/task-names` |
| `list_entries` | `GET /entries` |
| `rename_entry_task` | `PATCH /entries/:id` with `taskName` |
| `list_clients` | `GET /clients` |
| `create_client` | `POST /clients` |
| `update_client` | `PATCH /clients/:id`, without `archived` |
| `create_project` | `POST /projects`, without `subClientId` |

**The token fence.** `requireSession` refuses a token carrying `client_id`
unless `toolCall()` marked the `Request`, which only `/api/mcp` does. The
mark is an object in memory, so no client can send it. The token also
reaches PostgREST, so the database fences it as well. Every table the token
isn't meant to write carries a restrictive `connected_app()` policy
(`pnpm verify:schema` fails one that doesn't), which leaves the token:

- reading clients, sub-clients, projects, entries and the user's phones (so
  a renamed running entry still reaches them)
- adding clients and projects
- changing only the client form's fields on a client, `name` on a project
  and `task_name` on an entry, by the `connected_app_changes_only` trigger

`delete_account()` refuses it. Supabase tokens
all carry `aud: authenticated`, so MCP's audience binding is unavailable;
the fence covers what it guards against.

## Sign-in

| Method | Path | Notes |
|---|---|---|
| `POST` | `/auth/code` | **No auth.** `{ email }` → `200 {}`, whether or not the address has an account, so nobody learns which do, even while the project's email quota is spent, which goes to Sentry instead; GoTrue mails a sign-in code only to an existing one, which the macOS and phone apps then verify with GoTrue. It never creates an account. `429 RATE_LIMITED` past five a client address asks in an hour, an IPv6 address counting as its /64. Why it exists: `docs/setup.md` §7. Covered by `routes.test.ts`. |

## Health

| Method | Path | Notes |
|---|---|---|
| `GET` | `/health` | **No auth.** `{ ok }`: `200` while Postgres answers a query, `503` when it does not. The uptime monitor polls it (`docs/deploying.md` §3c), and the release gate asks a new build for it before promoting it, failing the release on anything but `200` (§3). |

## Errors

```json
{ "code": "TIMER_ALREADY_RUNNING", "message": "…", "details": { } }
```

| Code | Status | Meaning |
|---|---|---|
| `TIMER_ALREADY_RUNNING` | 409 | Stop the running timer first. |
| `NO_TIMER_RUNNING` | 409 | Nothing to stop. |
| `ENTRY_LOCKED` | 409 | Billed on a non-draft invoice. |
| `EXPENSE_LOCKED` | 409 | An expense billed on a non-draft invoice. |
| `EXPENSE_ALREADY_INVOICED` | 409 | The database's refusal when another invoice took an expense. Marking a draft sent answers it as `ENTRY_ALREADY_INVOICED`. |
| `ENTRY_ALREADY_INVOICED` | 409 | Marking a draft sent: another invoice billed an entry or expense in its period, or an entry was marked billed elsewhere, at the same moment. Open the draft again. Or a mark named an entry already on an invoice. |
| `INVOICE_STATUS_CHANGED` | 409 | Another request changed the invoice's status first. Read it again. |
| `ENTRY_NOT_FOUND` | 404 | |
| `NO_RATE_CONFIGURED` | 400 | No rate at any level for a billable entry. |
| `INVALID_PERIOD` | 400 | |
| `UNAUTHORIZED` | 401 | |
| `IMPORT_FILE_UNRECOGNIZED` | 422 | Not a Toggl export, or a row in it cannot be read; `message` names the line. |
| `ALREADY_SUBSCRIBED` | 409 | Checkout for a user already paid. |
| `NOT_SUBSCRIBED` | 409 | The portal for a user with no Stripe customer. |
| `CHECKOUT_NOT_FOUND` | 404 | No such Checkout session for this user. |
| `BILLING_UNAVAILABLE` | 503 | Stripe isn't configured on this deploy, or, from `checkout` and `portal`, `BILLING_LIVE` isn't `true`. |
| `VALIDATION_FAILED` | 422 | Zod parse failure (`details` carries the issues), an illegal state change such as deleting an issued invoice or an invalid status transition, a `PATCH` body that parses but maps to no column, or a reference to a record that is missing or another user's, such as a project's `clientId`. |
| `PAYMENT_REQUIRED` | 402 | While `BILLING_LIVE` is on (after the beta), the invoice PDF needs the paid plan. Get it in Settings. |
| `RATE_LIMITED` | 429 | A sixth sign-in code from one address within the hour. |
| `INTERNAL` | 500 | Unhandled error. Not part of `ErrorCode` in the schema package. |

`ENTRY_NOT_FOUND` is the generic 404 across resources — clients, projects,
invoices, expenses, payment profiles, settings and connected apps, not only
time entries.

**Success statuses:** `201` on a create, `200` on an idempotent replay of one
(a duplicate-key insert with a client-supplied id), `204` on a delete, `200`
otherwise.

**Retry policy:** 409, 5xx and network failures are worth retrying. Other 4xx
are rejections on the merits — an unchanged request fails identically, so
surface them rather than retrying. The one 429, `RATE_LIMITED`, is one address
asking for too many codes; its message says when to ask again.

## Timezones

`GET /summary`, `GET /stats` and `GET /calendar` accept a `tz` query
parameter (IANA, for example `America/Sao_Paulo`). "Today" is a local-calendar
question and the server cannot infer the caller's zone, so the client states
it; an invalid zone falls back to UTC rather than failing the request, because
a view that renders in the wrong zone beats a view that does not render.
`POST /timer/start`, `POST /timer/stop` and `PATCH /entries/:id` take `tz`
the same way, for the reads they include ([Including what a write changed](#including-what-a-write-changed)).

On a preview or in local dev, an `x-stint-now` header (ISO 8601) sets the
instant `/stats` reads as of, including when a write includes it, so a tester
can see the home screen as of another day. `/stats` measures a running timer
at that instant too. `/cron/reminders` picks the reminders due on that day.
Other writes and `/summary` stay on the real clock.

`GET /exports/entries` and `GET /exports/invoices` fall back the same way. The
zone dates each row and names the file, but every record is in the file
whatever the zone, so a wrong zone shifts dates rather than dropping work.

**The invoicing routes reject an invalid one instead.** `POST /invoices/preview`,
`POST /invoices` and `PATCH /invoices/:id` resolve the billing period in the
account's `billingTimeZone`, else `tz` (`billingZone` in `@stint/core`), and a
new or edited draft stores that zone. `GET /invoices`,
`GET /invoices/:id`, `/pdf`, `/status` and `POST /invoices/:id/work` derive a
draft in it when the draft has no zone, and sending dates the invoice on that zone's day. The zone decides
which entries are billed — falling back to UTC there would move the boundary
by hours and put the wrong work on an invoice. An **omitted** `tz` defaults to
UTC only on an account with no `billingTimeZone`, so a client there that means
a local period must send one; sending a zone-less draft without one is refused.

Day and week boundaries are computed by `@stint/core/calendar`, which resolves the
offset **at the candidate instant** rather than the current one. Using the
current offset is an hour wrong on DST transition days, which silently files
entries under the wrong date twice a year. Covered by tests across both US
transitions, Europe/London, Australia/Sydney, and Pacific/Chatham's 45-minute
offset.

Calendar grouping happens server-side so all three clients agree on which
days an entry falls on.
