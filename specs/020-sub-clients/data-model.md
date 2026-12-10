# Data model: a client can have sub-clients

## `sub_clients` (new)

| Column | Type | Rule |
| --- | --- | --- |
| `id` | `uuid` | Primary key, client-generated (`uuidv7()`) |
| `user_id` | `uuid` | Not null; with `client_id`, references `clients (id, user_id)`, so a sub-client can't sit under another user's client |
| `client_id` | `uuid` | Not null; never changes |
| `name` | `text` | Not blank. No uniqueness, as with clients |
| `hourly_rate` | `numeric(12,2)` | Null falls through to the client's; 0 is a rate |
| `color` | `text` | Null shows the client's color |
| `archived_at` | `timestamptz` | Archived, never deleted |
| `created_at`, `updated_at` | `timestamptz` | `updated_at` by the touch trigger |

- Unique `(id, client_id)`, the target of the project's foreign key.
- Index on `(client_id)`.
- RLS: `own_sub_clients` for all, `user_id = auth.uid()`; a restrictive
  policy refusing every write from a connected app.
- Grants as `clients` has.

## `projects` (changed)

- `+ sub_client_id uuid`, null for a project directly under its client or
  under none.
- Foreign key `(sub_client_id, client_id)` references
  `sub_clients (id, client_id)`: a project's sub-client is always one of
  its own client's.
- Index on `(sub_client_id)`.
- The connected-app fence on `projects` is unchanged, so an app still
  changes only a project's name.

## `invoices` (changed)

- `invoices_grouping_mode_check` gains `'sub_client'`.

## Functions (changed)

- `resolve_rate(override, project, sub_client, client, default)`: dropped
  and re-created with the fifth argument, with its grants.
- `resolve_entry_rate`, `unbilled_by_client`, `revenue_by_client`,
  `revenue_by_day`: each joins
  `sub_clients sc on sc.id = p.sub_client_id` and passes `sc.hourly_rate`.
- `unbilled_by_client` still groups by `p.client_id`, so a client's
  unbilled amount includes its sub-clients' (FR-011).
- `revenue_by_client` groups by `coalesce(p.sub_client_id, p.client_id)`
  and names the row from whichever it is (FR-009).
- `month_revenue` and `revenue_by_project`: dropped. No screen reads them.

## Rates

```text
entry → project → sub-client → client → your default
```

`RateContext` gains `subClientRate`; `RateSource` gains `'sub_client'`,
which the Clients screen shows as "from sub-client" and the export names
as the sub-client's.

## Shapes in `packages/schema`

- `SubClient`: `id`, `clientId`, `name`, `hourlyRate`, `color`,
  `archivedAt`.
- `Client` gains `subClients: SubClient[]`.
- `Project`, `CreateProject`, `UpdateProject` gain `subClientId`.
- `GroupingMode` gains `'sub_client'`; `ComputedLineItem.rateSource` gains
  `'sub_client'`.

## Shapes in `packages/core`

- `BillableEntry` gains `subClientName`, `subClientRate` and `clientName`.
- `ExportProject` gains `subClientId`; `entriesCsv` takes the sub-clients
  and writes a `Sub-client` column after `Client`.

## Lifecycle

- **Added** under a client, with the form's first unused color.
- **Edited**: name, rate, color.
- **Archived / restored**: its projects leave and rejoin the project
  lists; its logged time stays billable throughout.
- **A project moves** between its client and that client's sub-clients by
  `sub_client_id` alone. Its unbilled time is priced on read, so it takes
  the new chain's rate; issued invoices hold their own lines and don't
  change (FR-015).
