# Research: a client can have sub-clients

## Where a sub-client is stored

- **Decision**: its own table, `sub_clients`, and a nullable
  `projects.sub_client_id`. `projects.client_id` stays the client who pays.
- **Rationale**: every money path asks "which projects are this client's?"
  as `projects.client_id = invoice.client_id`: the draft loaders
  (`lib/drafts.ts`), `unbilled_by_client`, the two triggers that release a
  moved project from a draft, `lateEntries`, `unbilledDue` and the entries
  filter. With the payer left on the project, none of them changes, and a
  missed one can't drop a sub-client's time from an invoice unseen. A
  sub-client also can't carry billing details (FR-004) when the table has no
  such columns, and can't nest (FR-003) when it has no parent of its own.
- **Alternatives**: `clients.parent_id`, the intake's sketch. It makes
  color and name lookups free on every platform, since
  `clients.get(project.clientId)` already finds the sub-client. It costs a
  roll-up to the top-level client in each money path above, a filter on
  every flat client list (the invoice's Client field, the inbox, the import's
  match by name, the connector's `list_clients`), a one-level-deep trigger,
  and validation to keep billing fields off a sub-client. The display work
  it saves is five small lookups; the money work it adds is silent when
  wrong.

## How clients learn a client's sub-clients

- **Decision**: `GET /clients` returns each client with `subClients`,
  archived ones included; a project carries `subClientId`.
- **Rationale**: every platform already reads clients with archived ones to
  resolve a color, so one read still answers "whose work is this?". The
  route does a second flat read and groups in TypeScript, since the route
  tests' database shim has no embedded joins.
- **Alternatives**: a `GET /sub-clients` list: a second query, key and
  cache entry on three platforms for rows never wanted alone.

## Resolving a project's color and name

- **Decision**: one rule, written once per platform where the lookup lives
  today: the sub-client's name; the sub-client's color, else its client's.
  Web: `useProjectClients` (`use-project-colors.ts`), whose `useClients`
  map gains each sub-client under its own id with that resolved color.
  macOS: `TimerModel.projectColors`. Phone: `projectLookup`.
- **Rationale**: the today list, timeline, calendar, picker, tag and
  suggestions read the web hook, so they follow it. The phone's widgets,
  Live Activity and notification show the `detail` and `color` strings
  `projectLookup` hands them.
- **Alternatives**: the server sends color and name on each project: a new
  field on every payload, and a second source beside the client list.

## Home's bars, strip and legend

- **Decision**: the server keys them by who the work is for: the
  sub-client's id when the project has one, else the client's.
  `toClientOf` (`lib/rows.ts`) feeds the week; `revenue_by_client` feeds
  the month and groups by that same key. `buildHues` is unchanged, because
  `useClients` now finds a sub-client by id.
- **Rationale**: FR-009. These three are keyed on the server, so the hook
  doesn't reach them.
- **Alternatives**: split a client's segment in the browser: the month's
  money comes back already summed per client.

## The rate chain

- **Decision**: `resolve_rate` gains `p_sub_client_rate` between the
  project's and the client's; `resolveRate`'s `RateContext` gains
  `subClientRate`; `RateSource` gains `sub_client`. `rates.test.ts` gains
  the level in `LEVELS`, so every combination, zero included, is compared.
- **Rationale**: Constitution II. A new signature makes a caller that
  skipped the level fail to compile or to run, where
  `coalesce(sc.hourly_rate, c.hourly_rate)` passed as the client's rate
  would hide the level from the source a row reports.
- **Alternatives**: pre-coalesce into the client argument, as above.

## Grouping an invoice by sub-client

- **Decision**: a sixth `grouping_mode`, `sub_client`. A line's
  description is the sub-client's name, or the client's for time directly
  under it; lines key by description and rate as every grouped mode does,
  sorted by name with the client's own line last. It prints no supporting
  table of its own, so page 2 offers every table.
- **Rationale**: the owner's answer: one line per sub-client, beside task,
  project and day.
- **Alternatives**: a sub-client heading over another grouping: rejected in
  the spec.

## Offering "By sub-client"

- **Decision**: New invoice lists it only when the chosen client has a
  sub-client, archived or not. The server accepts it for any client.
- **Rationale**: FR-017. An archived sub-client's time is still billed.

## The form's first color

- **Decision**: a pure function in `packages/core`,
  `firstUnusedColor(palette, used)`, given the client's color and its
  sub-clients'. `ColorPicker` gains a `used` prop that fades those swatches.
- **Rationale**: FR-019 is a rule, so it gets a core test; the picker
  stays free of client data.

## Moving a project

- **Decision**: `PATCH /projects/:id` takes `subClientId`. A foreign key
  on `(sub_client_id, client_id)` refuses a sub-client of another client.
  A change of `clientId` that sends no `subClientId` clears it.
- **Rationale**: a project can't stay under a sub-client of a client it
  left, and the Mac app and the connector send no `subClientId`. The move
  doesn't change `client_id`, so no draft releases the project's time.

## Archiving

- **Decision**: `GET /projects` hides a project whose sub-client is
  archived, as it hides one whose client is. An archived client's
  sub-clients go with it because they are listed inside it.
- **Rationale**: the spec's edge cases; the entries stay billable because
  the draft loaders never looked at archived state.

## What is left alone

- **The Toggl import and the connector**: neither reads nor writes a
  sub-client. A restrictive policy keeps a connected app from writing the
  table, as the fence does for deletes.
- **Expenses**, the invoice's bill-to, tax, currency and terms: the
  client's, untouched.
- **The Mac app's project menu**: it shows no client name today, so only
  the pip changes.
