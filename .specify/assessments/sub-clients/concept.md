# Concept: A client can have sub-clients

- **Slug**: sub-clients
- **Created**: 2026-12-10
- **Recommended option**: B — A sub-client is a client under a client

## Options

### Option A — A project names who it's for
- **Sketch**: A project gains an optional "for" label with a color. Projects that share a label share its color, the pip shows it, and an invoice can be grouped by it. There is no new thing to manage: the label exists only on the projects that carry it.
- **Appetite**: small
- **Trade-offs**: Reaches the glance, several projects per sub-client and the invoice breakdown, and leaves rates and invoice gathering alone. But a name with a color that several projects share is a sub-client with nowhere to live: renaming, recoloring or archiving it means editing every project, and it can never hold a rate. Color starts answering to a label on a project, which is the rule `project-shades` was killed for bending.
- **Rabbit holes**: Two spellings of one label becoming two sub-clients; where a label's color is edited; growing into Option B one field at a time.

### Option B — A sub-client is a client under a client
- **Sketch**: A client can have sub-clients. A sub-client has a name, a color, an optional rate and its own projects, and is archived like a client; it has no billing details and is never invoiced. Wherever a task or project is shown, the pip is the sub-client's color. The client keeps its own color for projects run directly against it. An invoice to the client gathers its own time and every sub-client's, and can be grouped by sub-client. A user with no sub-clients sees nothing new except the way to add one.
- **Appetite**: medium
- **Trade-offs**: Meets every goal, and color keeps its one meaning, since a sub-client is whose work it is. The cost is a third level on web, macOS and phone, and changes where a mistake reaches a bill: the rate chain and which time an invoice gathers. Nothing is removed in exchange (constitution VII).
- **Rabbit holes**:
  - The per-sub-client rate. No user needs it, and it is the part that changes the rate logic written twice. Cutting it is the first lever if the budget runs short.
  - Billing fields a sub-client doesn't use, each needing a rule so a sub-client can't be half a client.
  - Moving a project under a sub-client after it has billed time. Issued invoices must not change; unbilled time may reprice only if the sub-client has its own rate.
  - Home rollups and legends, which list clients today.
  - Three clients to keep in step.

### Option C — Do nothing
- **Sketch**: Both users keep one project per sub-client and put the sub-client in the project's name.
- **Appetite**: none
- **Trade-offs**: No cost and no risk to billing. The pip stays one color and the name carries two things. No bill is wrong.
- **Rabbit holes**: None.

## Recommendation

Option B. Option A reaches the same goals for less, but it builds a sub-client
without admitting to one, and the first rename or rate sends it toward B
anyway. B is the only option where the owner's stated direction holds as
given: its own color, its own projects, an allowed rate, one invoice.

Proposed answers to the open questions, for the spec to confirm:

- **The client's own color**: kept. A project directly under the client shows it.
- **Today's stand-in projects**: the user adds a sub-client and moves projects under it by hand. Nothing is converted for them.
- **Expenses**: stay with the client in a first version.
- **Rollups and legends**: a sub-client appears as itself, in its own color, named with its client.
- **Per-sub-client rate**: in, as the owner asked, and the first thing cut if the budget runs short.
- **Toggl import**: unchanged.

## Out of Scope (for the recommended option)

- Billing a sub-client directly.
- Moving a sub-client to another client.
- More than one level beneath a client.
- A sub-client's own billing details, tax, currency, terms or billing period.
- Attributing an expense to a sub-client.
- Sub-clients in the Toggl import.
- A color on a project.

## Assumptions to Validate

- A sub-client's color can take priority on every surface that shows a pip, on all three platforms, without a second legend.
- An invoice grouped by sub-client reads clearly when some time belongs to the client directly.
- Moving a project under a sub-client leaves every issued invoice as it was.
- Two users are enough demand for a change that touches money.
- `docs/positioning.md` can say a client may have sub-clients without widening who Stint is for.
