# Contract: sub-clients in `/api/v1`

Shapes are the Zod schemas in `packages/schema`; `data-model.md` lists the
fields.

## New

| Route | Body | Answers |
| --- | --- | --- |
| `POST /clients/:id/sub-clients` | `{ id, name, hourlyRate?, color? }` | `201` the `SubClient`. `404` when the client isn't the caller's |
| `PATCH /sub-clients/:id` | any of `name`, `hourlyRate`, `color`, `archived` | `200` the `SubClient`. `clientId` is not accepted |
| `DELETE /sub-clients/:id` | none | `204`; archives, as `DELETE /clients/:id` does |

A retried `POST` with the same `id` lands on the same row.

## Changed

| Route | Change |
| --- | --- |
| `GET /clients`, `GET /clients/:id` | Each client carries `subClients`, archived ones included, in name order |
| `GET /projects` | Each project carries `subClientId`. A project under an archived sub-client is listed only with `includeArchived` |
| `POST /projects`, `PATCH /projects/:id` | Accept `subClientId`. `422` when it isn't one of `clientId`'s sub-clients. A `PATCH` that changes `clientId` and sends no `subClientId` clears it |
| `POST /invoices/preview`, `POST /invoices`, `PATCH /invoices/:id` | `groupingMode` accepts `sub_client`. Lines: one per sub-client and rate, then the client's direct time under the client's name |
| `GET /stats` | `week[].byClient` and the month's client rows are keyed by the sub-client's id where the work has one |
| `GET /exports/entries` | A `Sub-client` column after `Client`, empty for work with none |

## Unchanged

The timer and entry routes, the import routes, the connector's tools, and
every invoice field but `groupingMode`. An invoice's `clientId` is always a
client; a sub-client's id there is `404`, as an unknown client's is.
