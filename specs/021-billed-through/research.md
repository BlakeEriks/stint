# Research: billed elsewhere through a date

## Store the date, or read it from the marks

- **Decision**: read it: the latest local day of the client's marked
  entries on no invoice.
- **Rationale**: a stored date is a second record the import's cutoff and
  any later entry would contradict, and a migration besides.
- **Alternatives**: a `clients.billed_elsewhere_through` column, which
  would also tempt marking later entries automatically (Constitution I).

## One statement or two

- **Decision**: two PostgREST updates, mark then unmark, no SQL function.
- **Rationale**: each is idempotent, so a request that fails between them
  leaves the dialog showing what holds, and pressing again finishes it. A
  function would need a migration for no change the user can see.
- **Alternatives**: a `security invoker` function doing both in one
  `update ... set invoiced_elsewhere = started_at < $boundary`.

## Counting before the press

- **Decision**: `GET` with `?through` answers the counts the `PUT` would
  change; the dialog fetches it when the button is pressed.
- **Rationale**: the confirmation must say how many entries and hours, and
  only the server holds every entry.

## The PATCH field

- **Decision**: remove `invoicedElsewhere` from `UpdateTimeEntry`, with
  `markable`, `refuseUnmarkable` and their refusals.
- **Rationale**: only the entry dialog sends it; macOS, the phone and MCP
  never do.
