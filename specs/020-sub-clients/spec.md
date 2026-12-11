Closes #888

# Feature Specification: A client can have sub-clients

**Feature Branch**: `sub-clients`

**Created**: 2026-12-10

**Status**: Draft

**Input**: Issue #888. A contractor paid by one client, for work done for
several of that client's own clients, can't tell Stint who the work is for.
A project per sub-client leaves every pip one color and no room for the
projects beneath it; a client per sub-client splits the one invoice they
send. A client can have sub-clients, each with a name, a color, an optional
rate and its own projects, archived like a client and never invoiced. The pip
shows the sub-client's color wherever a task or project is shown, and one
invoice to the client covers every sub-client's time. Assessment:
`.specify/assessments/sub-clients/`, verdict go.

## Clarifications

### Session 2026-12-10

- Q: A project with unbilled time moves under a sub-client that has its own
  rate. Does that time take the new rate, and is the user told first? → A:
  It takes the new rate with no extra step, as editing a rate does today.
  (the owner's answer)
- Q: Is an invoice grouped by sub-client one line per sub-client, or a
  sub-client heading over another grouping? → A: One line per sub-client, a
  grouping beside task, project and day. (the owner's answer)
- Q: About how many sub-clients does each known user have under one
  client? → A: Eight or fewer, and the app sets no limit. Colors may repeat;
  the user archives a sub-client or changes a color to keep them apart.
- Q: Which name shows for a project under a sub-client, where its client's
  name shows today? → A: The sub-client's name only.
- Q: What color does the form start with when a sub-client is added? → A:
  The first color that neither the client nor any of its sub-clients uses,
  preselected and changeable.
- Q: How does the entries export show a sub-client? → A: A sub-client
  column beside client. Client stays the paying client; the column is empty
  for work with no sub-client.

## Design

[Clients](design/clients.html) · [Home](design/home.html) ·
[New invoice](design/new-invoice.html)

**Clients**

- **A client's heading** keeps its pip, name and rate, with `Edit` alone on
  the right.
- **A client's own projects** are plain rows under its heading, as today,
  each with its rate and where the rate comes from.
- **A sub-client** is a raised band below them, in name order: its pip, its
  name, and its rate, or the client's rate marked "from client". Clicking
  the band edits it; a pencil on the right says so.
- **A sub-client's projects** hang from a vertical line beneath its band,
  ending in `+ Project`. A project billing at its sub-client's rate says
  "from sub-client".
- **An archived sub-client** is its band alone, with an Archived badge and
  Restore.
- **A client's expenses** follow its sub-clients.
- **Each client's section ends with its adds**: `+ Project`,
  `+ Sub-client`, `+ Expense`. They move there from the heading, for every
  client. "No client" ends with `+ Project`.
- **Hover** lightens a project row or a band and brightens its pencil.
- **A client with no color** shows the hollow ring, on its heading and on
  everything billed to it directly.

**New sub-client**

- A dialog titled "New sub-client", or "Edit sub-client" with Archive in
  its footer, with the line "Northwind Trading pays.
  A sub-client is who the work is for." naming the client.
- **Name**, then **Hourly rate** with the hint "Blank bills at Northwind
  Trading's $150.00.", then **Color**.
- **Color** opens on the first swatch neither the client nor a sibling
  uses. A swatch already in use is faded and can still be picked.
- **Cancel** and **Add sub-client**.

**Edit project**

- **Client** lists each client with its sub-clients indented beneath it,
  each with its pip. Picking a sub-client moves the project under it.
- A project under a sub-client shows the sub-client's name, then the
  client's, in the field.
- **Hourly rate**'s hint reads "Defaults to the sub-client's rate." under a
  sub-client.

**Home**

- **Today's entries**, **the week's bars**, **the month's strip** and
  **today's timeline** take the sub-client's color.
- **The month's legend** names each sub-client beside its pip; the client's
  direct time is its own segment under the client's name.
- **The running timer's project tag** in the dock leads with the
  sub-client's pip.
- **The project picker** leads each row with the sub-client's pip and names
  the sub-client on the right.
- **A project directly under a client** shows the client's pip and name.

**New invoice**

- **Client** lists clients only, each with its own pip.
- **Show time as** gains "By sub-client" with the hint "One line per
  sub-client and rate.", between "By project" and "By day". A client with
  no sub-clients isn't offered it.
- **The preview's table** has one row per sub-client and rate, so a
  sub-client billed at two rates has two rows, and one row for the client's
  direct time under the client's name. Its columns, totals and the rest of
  the invoice are as today.
- **Page 2's supporting detail** offers the tables it offers today, Hours
  by project among them.

The menu bar and the phone app change only the pip's color and the name
beside it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See who the work is for (Priority: P1)

The user adds a sub-client under a client, gives it a name and a color, and
puts projects under it. From then on, wherever one of those projects or its
tasks is shown, on the web, in the menu bar and on the phone, the pip is the
sub-client's color and the name beside it is the sub-client's.

**Why this priority**: It is the problem both known users reported: one
color for all their work.

**Independent Test**: Under one client, add two sub-clients with different
colors and a project under each. Start a timer on each project in turn: the
pip and the name change with the sub-client, on every surface that shows
them.

**Acceptance Scenarios**:

1. **Given** a client with no sub-clients, **When** the user adds a
   sub-client with a name and a color, **Then** it is listed under that
   client.
2. **Given** a sub-client, **When** the user adds a project under it,
   **Then** the project is offered wherever projects are picked, with the
   sub-client's color and name.
3. **Given** a project under a sub-client, **When** its timer runs or one
   of its entries is listed, **Then** the pip is the sub-client's color.
4. **Given** a project directly under a client that also has sub-clients,
   **When** it is shown, **Then** the pip is the client's own color.
5. **Given** a sub-client with no color, **When** its work is shown,
   **Then** the pip is its client's color.
6. **Given** an existing project directly under a client, **When** the user
   moves it under one of that client's sub-clients, **Then** the project and
   all its entries show the sub-client's color and name.
7. **Given** a user with no sub-clients, **When** they use any screen,
   **Then** nothing differs from today except the way to add one, and
   where a client's add buttons sit.
8. **Given** a sub-client with work logged, **When** the home page's
   breakdowns and legends are shown, **Then** the sub-client appears as
   itself, in its own color.

---

### User Story 2 - One invoice, read by sub-client (Priority: P2)

The user invoices the client as they do today. The invoice covers the
client's own unbilled time and every sub-client's, and can be grouped by
sub-client so the client sees what each of its own clients cost.

**Why this priority**: Without it, sub-clients would split the bill, which
is the workaround this replaces. It follows Story 1 because an invoice
grouped by project already works for both users today.

**Independent Test**: Log time under two sub-clients and directly under
their client. Build one invoice for the client, grouped by sub-client: it
bills all three, with a total for each.

**Acceptance Scenarios**:

1. **Given** unbilled time under two sub-clients and under their client
   directly, **When** the user builds an invoice for the client, **Then**
   it holds all of that time.
2. **Given** that invoice, **When** the user groups it by sub-client,
   **Then** each sub-client's time is totaled under its name, and the
   client's direct time under the client's.
3. **Given** a sub-client, **When** the user picks who to invoice, **Then**
   the sub-client is not offered.
4. **Given** a client with sub-clients, **When** its unbilled amount is
   shown, **Then** it includes every sub-client's unbilled time.
5. **Given** an invoice already issued, **When** a project it billed is
   moved under a sub-client, **Then** the invoice's lines, names and totals
   are unchanged.

---

### User Story 3 - A sub-client's own rate (Priority: P3)

The user sets an hourly rate on a sub-client. Its projects bill at that
rate unless a project or an entry sets its own; a sub-client with no rate
bills at its client's.

**Why this priority**: The owner wants it allowed, and neither known user
needs it yet. It is the first thing cut if the build runs long.

**Independent Test**: Give a client a rate and one of its two sub-clients a
different rate. Log an hour under each and build an invoice: each hour
bills at the rate nearest to it.

**Acceptance Scenarios**:

1. **Given** a sub-client with a rate and a project with none, **When**
   the project's time is priced, **Then** it uses the sub-client's rate.
2. **Given** a sub-client with no rate, **When** its time is priced,
   **Then** it uses the client's rate, else the user's default.
3. **Given** a project or an entry with its own rate, **When** it is
   priced, **Then** that rate wins over the sub-client's.
4. **Given** a sub-client whose rate is 0, **When** its time is priced,
   **Then** it bills at 0 and does not fall back.
5. **Given** an invoice grouped by sub-client where two sub-clients bill at
   different rates, **When** it is read, **Then** each line shows its own
   rate.

---

### Edge Cases

- A sub-client is archived: it and its projects are hidden as an archived
  client's are, its logged time stays billable on the client's invoice, and
  it can be un-archived.
- A client with sub-clients is archived: its sub-clients are hidden with it,
  and return when it is un-archived.
- A sub-client is never deleted, because invoices name it.
- A sub-client can't have sub-clients of its own.
- A client has more sub-clients than there are colors: allowed, with no
  limit and no warning. Two share a color, and the name tells them apart.
- A project moves only between a client and that client's own sub-clients.
  Moving it to another client's sub-client is the move between clients that
  exists today.
- A sub-client's name matches a sibling's or its client's: allowed, as two
  clients may share a name today.
- A draft holds time from a project that is then moved under a sub-client:
  the draft shows the project under its new sub-client the next time it is
  read.
- A project with unbilled time moves under a sub-client that has its own
  rate: that time takes the sub-client's rate, as it does when a rate is
  edited today, with no extra step.
- The timer is running on a project when it moves: the running entry
  follows the project, and other devices show the new color.
- Time marked billed elsewhere through a date on the client: the date
  covers its sub-clients' time too.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A user MUST be able to add a sub-client under one of their
  clients, with a name, an optional color and an optional hourly rate.
- **FR-019**: The form that adds a sub-client MUST open with the first
  color that neither its client nor a sibling uses already selected, which
  the user can change or clear before saving. When every color is in use it
  opens with none.
- **FR-002**: A user MUST be able to rename, recolor, re-rate, archive and
  un-archive a sub-client.
- **FR-003**: A sub-client MUST belong to exactly one client, for good, and
  MUST NOT have sub-clients of its own.
- **FR-004**: A sub-client MUST NOT carry billing details, tax, currency,
  payment terms, payment details or a billing period. Those are the
  client's.
- **FR-005**: A project MUST be able to sit under a sub-client, and a user
  MUST be able to move a project between a client and that client's
  sub-clients.
- **FR-006**: A project directly under a client MUST stay possible when
  that client has sub-clients.
- **FR-007**: Wherever a project or a task is shown with a color, on web,
  macOS and phone, the color MUST be the sub-client's when the project sits
  under one that has a color, else the client's.
- **FR-008**: Wherever a project is shown with its client's name, a project
  under a sub-client MUST show the sub-client's name in its place, without
  the client's.
- **FR-009**: Breakdowns and legends that list clients MUST list a
  sub-client as itself, in its own color.
- **FR-010**: A sub-client MUST NOT be offered as the party an invoice is
  for.
- **FR-011**: An invoice for a client MUST gather that client's unbilled
  time and its sub-clients', and a client's unbilled amount MUST include
  both.
- **FR-012**: An invoice MUST be able to group by sub-client, as a grouping
  beside the ones it has: one line per sub-client and rate, and one for the
  client's direct time.
- **FR-013**: A rate MUST resolve from the entry, else the project, else
  the sub-client, else the client, else the user's default. A rate of 0 is
  a rate.
- **FR-014**: Every place that prices time MUST resolve the same rate for
  the same entry.
- **FR-015**: No change to a sub-client or to a project's place MUST alter
  an issued invoice.
- **FR-016**: Nothing MUST be converted on the user's behalf: no project
  becomes a sub-client, and no project moves, unless the user does it.
- **FR-020**: The entries export MUST name the sub-client in its own
  column beside the client, empty for work with none, and MUST name a rate
  that came from a sub-client as the sub-client's.
- **FR-017**: A user with no sub-clients MUST see no new state, column or
  step except the way to add a sub-client. A client's add buttons move to
  the end of its section for every user.
- **FR-018**: Every press that adds, edits, archives or moves MUST answer
  at once and take itself back with a reason if refused.

### Key Entities

- **Client**: who is invoiced. Gains zero or more sub-clients; keeps its
  own color, rate and billing details.
- **Sub-client**: who the work is for, under one client. A name, an
  optional color, an optional rate, an archived state, and its projects.
- **Project**: sits under a client directly, under one of its sub-clients,
  or under no client for internal work.
- **Invoice**: for a client, as today. Covers its sub-clients' time and
  can be grouped by sub-client.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Both known users name the sub-client from the pip alone on a
  running timer and on a listed entry, on each of the three platforms.
- **SC-002**: Neither known user keeps a sub-client's name inside a
  project's name.
- **SC-003**: One invoice to the paying client shows a total for each
  sub-client that adds up to the invoice's time total.
- **SC-004**: Zero issued invoices change in lines, names or totals.
- **SC-005**: A user adds a sub-client and moves an existing project under
  it in under a minute.
- **SC-006**: A user with no sub-clients sees no difference on any screen
  but the client's own.

## Assumptions

- The user is still one contractor sending their own invoice;
  `docs/positioning.md` gains a line saying a client can have sub-clients.
- The client keeps its own color, shown on projects directly under it. The
  owner leans yes.
- A sub-client is added new under a client. Turning an existing client into
  a sub-client, moving a sub-client to another client, and billing a
  sub-client directly are out of this version.
- Sub-clients are managed on the web, where clients are managed today. The
  menu bar and the phone read clients and don't edit them, and the same
  holds for sub-clients.
- Expenses stay with the client, and an invoice grouped by sub-client lists
  them as it lists them today.
- The Toggl import and the Claude connector are unchanged: neither creates
  or moves a sub-client.
- A project takes no color of its own.
- What the feature removes, or why nothing, is named in the plan
  (constitution VII).
