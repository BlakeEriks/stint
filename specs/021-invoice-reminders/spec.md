Closes #784

# Feature Specification: Email me when an invoice is due or overdue

**Feature Branch**: `invoice-reminders`

**Created**: 2026-11-30

**Status**: Draft

**Input**: Issue #784. A contractor who bills on a schedule learns that a
period is ready to invoice, or that an invoice is overdue, only when they
open Stint and read the inbox (#482). If they don't open it, the invoice
goes out late and they get paid late. Stint emails the contractor, and only
the contractor, once when either inbox item appears, with one setting that
turns them all off. Positioning's "The app sends no mail" becomes "Stint
never emails your client." The smaller version of #434: no auto-drafting,
no digest, no repeats.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Hear that a period is ready to invoice (Priority: P1)

Acme is billed monthly. November ends with $4,250.00 of Acme's work on no
invoice. The next morning an email arrives: "Acme: November is ready to
invoice". It names the amount and links to the inbox. She makes the invoice
that day.

**Why this priority**: Late invoices are the problem the issue names.

**Independent Test**: A client with a monthly schedule, billable work last
month and no invoice for it. Run the daily job: one email arrives.

**Acceptance Scenarios**:

1. **Given** a scheduled client's period ended with billable work and no
   invoice covers it, **When** the daily job runs, **Then** the contractor
   gets one email naming the client, the period and the amount, linking to
   the inbox.
2. **Given** that email was sent, **When** the job runs again, the same day
   or later, **Then** no second email is sent for that period.
3. **Given** an invoice already covers the period, **Then** no email.

---

### User Story 2 - Hear that an invoice is overdue (Priority: P1)

INV-0042 to Acme was due Nov 3 and isn't marked paid. When it reaches the
inbox as overdue, an email arrives: "INV-0042 to Acme is 8 days late".

**Why this priority**: It is the other inbox item the issue names.

**Independent Test**: A sent invoice whose due date is past the inbox's
grace. Run the daily job: one email arrives.

**Acceptance Scenarios**:

1. **Given** a sent invoice has just become overdue in the inbox, **When**
   the job runs, **Then** one email names the invoice, the client, the
   amount and the due date, linking to the inbox.
2. **Given** that email was sent, **When** the job runs again, **Then** no
   second email.
3. **Given** the invoice is marked paid first, **Then** no email.

---

### User Story 3 - Turn them off (Priority: P2)

She'd rather check the inbox herself. In Settings, under Inbox, she
unchecks "Email me when an invoice is due or overdue". No reminder is sent
after that.

**Acceptance Scenarios**:

1. **Given** the setting is off, **When** the job runs, **Then** no
   reminder is sent to her, whatever the inbox holds.
2. **Given** a new account, **Then** the setting is on.

### Edge Cases

- The job doesn't run one day: the next day's run still sends what became
  due or overdue since, as long as it is within 3 days.
- An item older than that when reminders start (the day this ships, or
  the day she turns them back on) is not emailed: the inbox already shows
  it, and a backlog of old reminders reads as spam.
- The day's reminders reach their limit: the rest wait for the next run.
- Sending fails: that reminder is not recorded as sent, so the next run
  tries it again.
- An overdue invoice's client is archived: the email names the invoice
  alone.
- The account is deleted: its sent-reminder records go with it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Once a day, Stint MUST find each account's `due` and
  `overdue` inbox items by the inbox's own rules.
- **FR-002**: For each item that appeared within the last 3 days, and was
  never emailed, it MUST email the account's sign-in address once.
- **FR-003**: It MUST NOT send any item a second time, however often the job
  runs or retries.
- **FR-004**: The email MUST name the client and the period or invoice, its
  amount, and link to the inbox and to Settings.
- **FR-005**: It MUST NOT email anyone but the account holder, nor about
  stale drafts or the inbox's entry checks, nor as a digest.
- **FR-006**: One setting MUST turn all reminders off, on by default.
- **FR-007**: All reminders together MUST stay at or under 50 in any 24
  hours, leaving the rest of the sending limit to sign-in.
- **FR-008**: The job MUST refuse any caller but the scheduler.

### Key Entities

- **Sent reminder**: which account, which kind (`due` or `overdue`), which
  item (the client and period start, or the invoice), and when it was sent.
- **Reminder setting**: on or off, per account.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A due or overdue item reaches the contractor's email within a
  day of appearing in the inbox.
- **SC-002**: No item is ever emailed twice.
- **SC-003**: Sign-in mail is never refused for reminders: reminders use at
  most half the daily sending limit.
- **SC-004**: No new fixed cost.

## Assumptions

- The daily job and the mail service run on free tiers already in use.
- The phone and macOS apps ignore the new setting; it is set on the web.
