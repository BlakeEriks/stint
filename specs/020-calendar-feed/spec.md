Closes #783

# Feature Specification: Meetings on my calendar show on the Stint calendar, ready to log

**Feature Branch**: `calendar-feed`

**Created**: 2026-11-30

**Status**: Draft

**Input**: Issue #783. A contractor whose billable work includes scheduled
meetings re-types each one into Stint, and a meeting they forget never
reaches an invoice. Google, Outlook and iCloud each publish a calendar as a
read-only feed link, so Stint can read one with no sign-in to any provider.
The user pastes the link once in Settings; the web calendar draws that
calendar's timed events beside their entries as proposals. A proposal is
never an entry: pressing one opens Add entry with the event's title and
times, and the user picks the project and saves (Constitution I). The
assessment's verdict was needs-clarification on weak evidence of need
(`.specify/assessments/calendar-integration/decision.md`); the owner chose
to build it anyway, as Option B of its `concept.md`.

## Clarifications

### Session 2026-11-30

- Q: One feed or several? → A: One per account. The meetings a client invites her to land on her own calendar, so one feed covers the common case; several adds a list to manage for a case nobody has measured. The stored shape allows more later. (decided autonomously)
- Q: How is the link held, and does the API return it? → A: Stored server-side, readable by its owner's account alone, and never returned after it is saved: Settings shows its host and save date. A link on screen is a link in a screenshot; she replaces it by pasting a new one. (decided autonomously)
- Q: What does "already logged" mean? → A: The entry remembers the event occurrence it came from: the event's id and the occurrence's original start, so an occurrence that later moves still reads as logged. A match by time would mislabel any entry that happens to sit at a meeting's hours; that case is "overlapping" instead, and she decides. (decided autonomously)
- Q: Which events are declined? → A: Those where an attendee with the email she signs in with has declined. The feed doesn't say which attendee is her otherwise; one shown in error creates nothing on its own. (decided autonomously)
- Q: Is the link checked when saved, or only when read? → A: Both. Saving reads it once, so a wrong or blocked link is refused at the field where she pasted it; every later read can still fail and says so on the calendar. (decided autonomously)
- Q: Free plan? → A: Yes. `docs/positioning.md` makes tracking free and complete and only the invoice download paid; a proposal is tracking. (decided autonomously, as positioning says)

## Design

[`design/calendar-feed.html`](design/calendar-feed.html): Week, Settings
and Add entry. Picked by the owner on the issue: A, Lanes.

- **A proposal**: a dashed block with no fill, on its day and hours: the
  event's title, then its times. Hover fills it as a block does. Pressing it
  opens Add entry.
- **Lanes**: a proposal overlapping an entry takes its own lane beside it,
  as two overlapping entries do, so its title always reads; the entry beside
  it is narrowed.
- **Overlapping**: its border and second line in `--warning`, the line
  reading "Overlaps an entry".
- **Logged**: the proposal goes; the entry made from it carries ◷ after its
  task.
- **Legend**: "From your calendar" with a dashed swatch, while proposals
  show.
- **Feed failed**: under the grid: "Couldn't read your calendar feed:
  \<reason>. Entries are unaffected." and a link, "Check the link in
  Settings".
- **No feed**: the calendar as today.
- **Settings, Calendar feed**: "Your calendar's meetings show on Week, ready
  to log. Paste its secret iCal address from Google, Outlook or iCloud."
  With none, a field and **Save link**, which reads **Checking…** while the
  server reads it; a refusal shows under the field and saves nothing. Saved,
  the host and "Saved Nov 30", with **Replace link** and **Remove**.
- **Add entry from a proposal**: the dialog as ever, with the task and
  times filled and no project; its description reads "From your calendar.
  Pick the project it's billed to."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Log a meeting from the calendar (Priority: P1)

She copies her Google calendar's secret address and pastes it under
Calendar feed in Settings. On the Stint calendar, Tuesday's 10:00–10:45
"Acme weekly sync" shows as a faint block beside her entries. She presses
it; Add entry opens with "Acme weekly sync", Tuesday, 10:00 and 10:45
filled in. She picks Acme's project and saves. The block now reads as
logged.

**Why this priority**: It is the whole feature: a meeting becomes an entry
in one press and a project choice.

**Independent Test**: Save a feed link whose calendar has a timed event this
week. Open the calendar, press the event, pick a project, save.

**Acceptance Scenarios**:

1. **Given** no feed is saved, **Then** the calendar draws only entries, as
   today.
2. **Given** a saved feed with timed events in the week on screen, **Then**
   each is drawn on its day and hours as a proposal, distinct from an entry.
3. **Given** she presses a proposal, **Then** Add entry opens with the
   event's title as the task and its date, start and end as the times, and
   no project chosen.
4. **Given** she saves it, **Then** the entry is created as any other, and
   the proposal gives way to it, the entry marked as from her calendar.
5. **Given** she cancels, **Then** nothing is created.

---

### User Story 2 - Tell what's already logged (Priority: P2)

She logged Monday's standup from its proposal last week, and typed
Wednesday's client call by hand at roughly its time. On the calendar the
standup shows only as her entry, marked as from her calendar; the call reads as overlapping an entry, so she
knows to look before logging it again.

**Why this priority**: Without it, every meeting stays offered after it is
logged, and logging it twice bills it twice.

**Independent Test**: Log one proposal through Add entry; draw an entry by
hand across another event's hours. View the week.

**Acceptance Scenarios**:

1. **Given** an entry made from an event, **Then** that event is no longer
   offered, and the entry is marked as from her calendar.
2. **Given** that entry is deleted, **Then** the event is offered again.
3. **Given** an event not logged whose hours overlap any entry, **Then** its
   proposal is marked overlapping and still opens Add entry when pressed.
4. **Given** an event not logged and overlapping nothing, **Then** it is an
   ordinary proposal.

---

### User Story 3 - Manage the link (Priority: P2)

Settings shows that a feed is saved and from where ("calendar.google.com"),
never the link itself. She replaces it by pasting a new one, or removes it,
after which the calendar draws entries only.

**Why this priority**: The link is a credential: anyone holding it reads her
calendar. She must be able to replace a leaked one and remove it.

**Independent Test**: Save a link, reload Settings, replace it, remove it.

**Acceptance Scenarios**:

1. **Given** no feed, **Then** Settings offers a field to paste a link.
2. **Given** she saves a link that reads as a calendar, **Then** Settings
   shows its host and when it was saved, and never the link.
3. **Given** she saves a link that can't be read, isn't a calendar, or
   points at a private or internal address, **Then** it is refused with the
   reason and nothing is saved.
4. **Given** a saved feed, **When** she pastes a new link, **Then** it
   replaces the old one by the same checks.
5. **Given** a saved feed, **When** she removes it, **Then** no feed remains
   and the calendar draws entries only. Entries made from it stay as they are.

---

### User Story 4 - A feed that stops working says so (Priority: P3)

A client's admin turns off calendar sharing. The next time she opens the
calendar, a line under the grid says the feed couldn't be read and why,
with a link to Settings. Her entries are drawn as always.

**Why this priority**: Otherwise a blocked feed looks like a week with no
meetings, and meetings go unbilled unnoticed.

**Independent Test**: Save a feed, then make its link fail. Open the
calendar.

**Acceptance Scenarios**:

1. **Given** the feed can't be read, **Then** the calendar says so under the
   grid, with a link to Settings, and draws every entry.
2. **Given** the feed reads again, **Then** the line goes and proposals
   return.

### Edge Cases

- An all-day event: never a proposal.
- An event with no length, or cancelled: never a proposal.
- An event she declined, where the feed lists her by the email she signs in
  with: never a proposal. Declined under another email: shown; a proposal
  creates nothing on its own.
- A recurring event: each occurrence in the week is its own proposal, at the
  wall-clock time of its own time zone, across a daylight-saving change, with
  removed occurrences gone and moved ones at their new time.
- An event in another time zone: drawn at the instant it happens, in her
  time zone, as entries are.
- An event crossing midnight: drawn on each day it touches, as an entry is.
- An event that moves after she logged it: the entry stays as it is, and
  the moved event is still not offered, since it is the same event.
- An event with no title: Add entry opens with an empty task.
- A feed link that redirects: followed a few times, each hop held to the
  same address rule; a hop to a private address fails the read.
- A very large feed or a slow one: the read gives up past a size and a time
  limit and reports the failure as any other.
- The proposals answer after the entries: the grid paints with its entries
  and the proposals join when read; a slow feed never holds the grid back.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A user MUST be able to save one calendar feed link, replace
  it, and remove it.
- **FR-002**: Saving MUST read the link once and refuse it, saving nothing,
  if it can't be reached, isn't a calendar, or resolves to a private,
  loopback, link-local or otherwise internal address, at any redirect hop.
- **FR-003**: After it is saved, the link MUST never be returned to any
  client; the API returns only its host and when it was saved.
- **FR-004**: The link MUST be readable only by its owner's account.
- **FR-005**: The calendar MUST draw the feed's timed events in the period on
  screen as proposals, read when the period is shown. No job reads feeds in
  the background, and no event is stored.
- **FR-006**: All-day, zero-length, cancelled, and declined-by-the-account's-
  email events MUST NOT be proposals.
- **FR-007**: Recurring events MUST expand to their occurrences in the period,
  honoring removed and moved occurrences and each event's own time zone.
- **FR-008**: Pressing a proposal MUST open Add entry with the event's title
  and times and no project. Nothing is created until she saves.
- **FR-009**: An entry saved from a proposal MUST remember the event
  occurrence it came from; a proposal whose occurrence an entry remembers is
  not drawn, and that entry carries a mark saying it came from her calendar.
- **FR-010**: A proposal not logged whose hours overlap an entry MUST be
  marked overlapping, and still offer Add entry.
- **FR-011**: A feed that fails to read MUST be said under the calendar, with
  a link to Settings; entries draw regardless.
- **FR-012**: The feature MUST be on every plan, free included.

### Key Entities

- **Calendar feed**: one per account: the link, when it was saved. Readable
  by its owner only; the link leaves the server only to be fetched.
- **Proposal**: an event occurrence in the period on screen, read from the
  feed on request, never stored: its occurrence key, title, start and end.
- **Entry's source event**: on an entry, the occurrence key of the event it
  was made from, or none.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Logging a meeting on the calendar takes one press, a project
  choice and a save, with no times typed.
- **SC-002**: No proposal is ever an entry without her save.
- **SC-003**: A logged meeting is never offered as unlogged.
- **SC-004**: A feed that fails is always said on the calendar; it never
  reads as an empty week.

## Assumptions

- Web only. The macOS and phone apps ignore the new field on an entry.
- Tracking is free and complete (`docs/positioning.md`, Price), and
  proposals are tracking, so they are on the free plan.
- Feeds lag their calendar by up to hours (undocumented), which suits
  logging after the fact.
- Out of scope, as the issue says: writing to the calendar; any entry
  created without her press; signing in to Google, Microsoft or Apple;
  starting a timer from a meeting as it begins; changing an entry when its
  event later moves; scheduling and teams.
- What it removes (Constitution VII): nothing. It adds a source, and no
  existing state covers it.
