# Data model: calendar feed

## `calendar_feeds`

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | uuid pk → `auth.users` on delete cascade | one feed per account |
| `url` | text, 1–2048 chars | `https:` only; never selected into a response |
| `saved_at` | timestamptz default now() | |

RLS: select, insert, update, delete own row. Restrictive
`no_connected_app` on every command. Granted to `authenticated`, not `anon`.

## `time_entries.calendar_event`

`text null`, at most 1024 chars: the occurrence key an entry was made from.
Written by `POST /entries`; a connected app's update can't change it.

## Proposal (derived, never stored)

`{ key, title, startedAt, endedAt }`, from `feedEvents()`.
