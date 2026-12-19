-- A client can have sub-clients: who the work is for, under who pays
-- (`specs/020-sub-clients/`). Its own table and not `clients.parent_id`, so
-- `projects.client_id` stays the payer and no invoice, draft or unbilled
-- rollup changes which projects it gathers. The table has no billing
-- columns and no parent of its own, so a sub-client can't be invoiced or
-- nested.

create table sub_clients (
  -- Client-generated UUIDv7 on POST, so a retried insert is idempotent.
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  -- Never changes: no route writes it.
  client_id    uuid not null,
  name         text not null check (length(trim(name)) > 0),
  -- Null falls through to the client's rate; 0 is a rate.
  hourly_rate  numeric(12,2),
  -- Null shows the client's color.
  color        text,
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- `00000000000032_client_same_owner.sql` has why this is a constraint.
  constraint sub_client_client_same_owner
    foreign key (client_id, user_id) references clients (id, user_id)
    on update restrict,
  -- The key a project's reference points at.
  constraint sub_clients_id_client_key unique (id, client_id)
);

create index sub_clients_client_idx on sub_clients (client_id);

create trigger t_sub_clients_touch before update on sub_clients
  for each row execute function touch_updated_at();

alter table sub_clients enable row level security;
create policy own_sub_clients on sub_clients for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
-- A connector reads sub-clients, which `GET /clients` and `GET /projects`
-- answer with; no tool writes one.
create policy no_connected_app_insert on sub_clients as restrictive
  for insert to authenticated with check (not (select connected_app()));
create policy no_connected_app_update on sub_clients as restrictive
  for update to authenticated using (not (select connected_app()));
create policy no_connected_app_delete on sub_clients as restrictive
  for delete to authenticated using (not (select connected_app()));

grant select, insert, update, delete on sub_clients to authenticated;
revoke all on sub_clients from anon;
-- The reminder job reads the inbox's rows as `service_role` (`loadDueRows()`).
grant select on sub_clients to service_role;

-- Null for a project directly under its client, or under none.
alter table projects add column sub_client_id uuid;

-- A project's sub-client is one of its own client's, so of its own owner.
-- A composite key skips a null `client_id`, which the check refuses.
alter table projects
  add constraint project_sub_client_same_client
  foreign key (sub_client_id, client_id) references sub_clients (id, client_id)
  on update restrict;

alter table projects
  add constraint project_sub_client_needs_client
  check (sub_client_id is null or client_id is not null);

create index projects_sub_client_idx on projects (sub_client_id);
