-- A calendar's read-only feed link, and the event an entry was made from
-- (#783).
--
-- The link is a credential: anyone holding it reads the calendar. Its owner
-- alone reads it, a connected app not at all, and no route answers with it
-- once saved (`/api/v1/calendar-feed`). One per account.

create table calendar_feeds (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  url      text not null check (char_length(url) between 1 and 2048),
  saved_at timestamptz not null default now()
);

alter table calendar_feeds enable row level security;
create policy select_own_calendar_feed on calendar_feeds
  for select using (user_id = auth.uid());
create policy insert_own_calendar_feed on calendar_feeds
  for insert with check (user_id = auth.uid());
create policy update_own_calendar_feed on calendar_feeds
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy delete_own_calendar_feed on calendar_feeds
  for delete using (user_id = auth.uid());
create policy no_connected_app on calendar_feeds as restrictive to authenticated
  using (not (select connected_app())) with check (not (select connected_app()));

grant select, insert, update, delete on calendar_feeds to authenticated;
revoke all on calendar_feeds from anon;

-- The feed event an entry was made from, so the calendar stops offering it.
-- Set on create; a connected app's update can't change it
-- (`connected_app_changes_only`).
alter table time_entries
  add column calendar_event text
  check (char_length(calendar_event) between 1 and 1024);
