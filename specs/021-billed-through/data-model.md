# Data model: billed elsewhere through a date

No table changes. The existing `time_entries.invoiced_elsewhere` is the
mark; `entry_billed_once` keeps it off any entry on an invoice.

A client's entries are those whose `project_id` is one of its projects.
The boundary is the start of the day after `through` in the billing zone
(`billingZone(settings, tz)`).

- **Mark**: `invoiced_elsewhere = false`, `invoice_id is null`,
  `ended_at is not null`, `started_at < boundary`.
- **Unmark**: `invoiced_elsewhere = true`, `invoice_id is null`,
  `started_at >= boundary`, or any `started_at` when `through` is null.
- **Current date**: the local day of the latest `started_at` among the
  client's entries with `invoiced_elsewhere` and no invoice.
