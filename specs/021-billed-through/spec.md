Closes #795

# Feature Specification: Mark a client's entries billed elsewhere through a date

**Feature Branch**: `billed-through`

**Created**: 2026-11-30

**Status**: Draft

**Input**: Issue #795. A contractor who moves to Stint partway through work
for a client has entries that were billed in another tool. Today the only
way to mark them is the "Billed elsewhere" checkbox in the entry dialog, one
entry at a time. Until they are marked, the Unbilled card and the next draft
count work the client already paid for. The issue asks for one action on
the client: "Billed through [date]", confirmed with how many entries and
hours it marks, undone by an earlier date or by clearing it. It removes the
per-entry checkbox.

## Clarifications

### Session 2026-11-30

- Q: Does the client store the date, or does the action mark entries once?
  → A: It marks once, and the date shown is read from the entries: the
  latest day on which one of the client's unbilled entries is marked billed
  elsewhere. A stored date would be a second record of what the marks
  already say, and the two would disagree as soon as an import marked
  entries or a later entry fell before the date. Read from the marks, the
  date also shows what an import's "Invoiced through" set. (decided
  autonomously)
- Q: What happens to an entry tracked later that falls before the date? →
  A: Nothing: it stays unbilled, since the app marks nothing without the
  user's say-so (Constitution I). It counts in Unbilled, where the user
  sees it, and setting the same date again marks it, with a confirmation
  that counts it. (decided autonomously)
- Q: How does an unmark treat entries a draft has picked up since? → A: A
  draft cannot pick up a marked entry: a build takes only unmarked work. An
  entry a draft held before it was marked stays held and leaves the draft's
  lines while marked; an unmark puts it back on that draft, as unticking
  the checkbox does today. Entries on a sent invoice are never marked or
  unmarked. (decided autonomously)
- Q: What does setting a date do to marked entries after it? → A: Unmarks
  them. After the action, the client's unbilled, finished entries are marked
  exactly when they start on or before the date, so one action both marks
  and undoes. Clearing unmarks all of them. (the issue's answer, made one
  rule; decided autonomously)
- Q: Which day is an entry's? → A: The local day it starts on, in the
  account's billing time zone, else the device's, as an invoice's period
  reads it. The import's cutoff reads the file's day the same way.
  (decided autonomously)
- Q: Do non-billable entries mark? → A: Yes, as the import marks them. Their
  hours are counted in the confirmation too, since the confirmation says
  what changes. (decided autonomously)
- Q: Where does the action live? → A: In the client's Edit dialog, the one
  place a client's settings are changed; the Clients list keeps one Edit per
  client (`client-list.tsx`). (decided autonomously)
- Q: Does `invoicedElsewhere` on `PATCH /entries/:id` go? → A: Yes. Only the
  entry dialog's checkbox sends it; the macOS and phone apps and the MCP
  tools read the field but never write it. (decided autonomously)

## Design

No design review: the action is one date field and one button in the
client's Edit dialog, with the app's existing confirmation, so there is no
choice of layout for the reviewer to make first. (decided autonomously)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Mark a client's earlier work billed (Priority: P1)

On a client's Edit dialog the user picks the last date they billed in their
old tool and presses Mark billed. A confirmation says how many entries and
hours that marks. On confirming, those entries are billed elsewhere: they
leave Unbilled and no draft bills them.

**Why this priority**: It is the whole feature.

**Independent Test**: With unbilled entries for a client on Mar 30, Mar 31
and Apr 1, set the date to Mar 31 and confirm: the first two are marked,
the third is not, and the dialog then reads "Billed through Mar 31".

**Acceptance Scenarios**:

1. **Given** a client with unbilled entries before and after a date,
   **When** the user marks it billed through that date, **Then** the
   confirmation counts the entries on or before it and their hours, and
   confirming marks exactly those.
2. **Given** an entry on a sent invoice before the date, **When** the user
   marks the client, **Then** that entry is untouched and not counted.
3. **Given** a running entry, **When** the user marks the client through
   today, **Then** the running entry is untouched and not counted.
4. **Given** another client's entry before the date, **When** the user marks
   this client, **Then** the other client's entry is untouched.
5. **Given** no unbilled entry on or before the date, **When** the user
   presses Mark billed, **Then** the confirmation says nothing changes.

---

### User Story 2 - Undo a mistaken mark (Priority: P2)

The user who marked through the wrong date sets an earlier one, or clears
it. The entries after the new date are unbilled again.

**Why this priority**: A mark is easy to make by mistake, and the issue
removes the per-entry checkbox that undid one.

**Independent Test**: Mark through Mar 31, then set Mar 15: entries from
Mar 16 to Mar 31 are unbilled again. Clear the date: every entry is.

**Acceptance Scenarios**:

1. **Given** entries marked through Mar 31, **When** the user sets Mar 15,
   **Then** the confirmation counts the entries it unmarks, and confirming
   unmarks exactly those after Mar 15.
2. **Given** marked entries, **When** the user clears the date, **Then**
   every one of the client's unbilled entries is unmarked.
3. **Given** a draft that held an entry before it was marked, **When** it is
   unmarked, **Then** it is back on that draft.

### Edge Cases

- An entry starting before midnight in the billing zone belongs to that
  day, even if it ends after.
- An entry tracked later on a date already marked stays unbilled until the
  user sets the date again.
- Two presses race: each counts what it changed; the dialog shows the
  date the server reads afterward.
- An entry with no project belongs to no client, so no client's action
  reaches it.
- An archived client's entries mark the same way.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The API MUST, for one client and a date, mark billed elsewhere
  every one of that client's finished entries on no invoice that starts on
  or before the date, and unmark every such entry after it.
- **FR-002**: The API MUST, for one client and no date, unmark every one of
  that client's entries on no invoice.
- **FR-003**: The API MUST, before writing, answer how many entries and how
  many hours the same request would mark and unmark.
- **FR-004**: The API MUST answer the client's current date: the latest
  local day of its marked, unbilled entries, or none.
- **FR-005**: The web app MUST confirm every mark or unmark with its counts
  before writing, and show a pending state on the control while the server
  answers (Constitution VI).
- **FR-006**: Entries on an invoice and running entries MUST never be marked
  or unmarked by it.
- **FR-007**: The entry dialog's "Billed elsewhere" checkbox and
  `invoicedElsewhere` on `PATCH /entries/:id` MUST be removed.

### Key Entities

- **Time entry's billed-elsewhere mark**: the existing flag on each entry;
  no new field. A client's "billed through" date is read from it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Marking any number of a client's earlier entries takes one
  confirmed action, where today it takes one dialog per entry.
- **SC-002**: After the action, the Unbilled card and a new draft for the
  client count none of the marked work.

## Assumptions

- What it removes (Principle VII): the entry dialog's "Billed elsewhere"
  checkbox, its story and its jsdom test; `invoicedElsewhere` on
  `PATCH /entries/:id`, with its route test, its mock and its parity cases.
  No new state or column: the date is read from the marks.
- The macOS and phone apps get no surface; they never marked entries.
