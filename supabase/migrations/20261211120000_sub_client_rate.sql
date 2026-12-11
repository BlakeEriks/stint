-- A sub-client's rate sits between the project's and the client's
-- (`specs/020-sub-clients/`): entry, project, sub-client, client, default.
--
-- `resolve_rate` takes the level as its own argument, and the old signature
-- is dropped, so a caller that skipped it fails rather than bills at the
-- client's rate. `coalesce(sc.hourly_rate, c.hourly_rate)` passed as the
-- client's would resolve the same money and hide the level.
--
-- `month_revenue` and `revenue_by_project` go: no screen reads them, and each
-- would need the level.
drop function month_revenue(uuid, timestamptz, timestamptz);
drop function revenue_by_project(uuid, timestamptz, timestamptz);
drop function resolve_rate(numeric, numeric, numeric, numeric);

-- No `set search_path`, which would block inlining:
-- `00000000000010_one_rate_chain.sql` has why that is safe.
create function resolve_rate(
  p_rate_override   numeric,
  p_project_rate    numeric,
  p_sub_client_rate numeric,
  p_client_rate     numeric,
  p_default_rate    numeric
)
returns numeric
language sql
immutable
parallel safe
as $$
  select coalesce(
    p_rate_override, p_project_rate, p_sub_client_rate, p_client_rate,
    p_default_rate
  )
$$;

revoke all on function resolve_rate(numeric, numeric, numeric, numeric, numeric) from public, anon;
grant execute on function resolve_rate(numeric, numeric, numeric, numeric, numeric) to authenticated;

-- The callers keep their signatures and columns, so `create or replace`
-- keeps each one's grant.

-- The sub-client and the client are reached THROUGH the project, so an entry
-- with no project resolves past all three levels to the user default.
create or replace function resolve_entry_rate(p_entry_id uuid)
returns numeric
language sql stable as $$
  select resolve_rate(e.rate_override, p.hourly_rate, sc.hourly_rate, c.hourly_rate, s.default_hourly_rate)
  from time_entries e
  left join projects      p  on p.id = e.project_id
  left join sub_clients   sc on sc.id = p.sub_client_id
  left join clients       c  on c.id = p.client_id
  left join user_settings s  on s.user_id = e.user_id
  where e.id = p_entry_id
$$;

-- Still grouped by `p.client_id`, who pays: a client's unbilled amount
-- includes its sub-clients'.
create or replace function unbilled_by_client(
  p_user_id uuid,
  p_now     timestamptz default now()
)
returns table (
  client_id     uuid,
  client_name   text,
  currency      char(3),
  seconds       bigint,
  amount        numeric,
  unrated_count bigint,
  oldest_at     timestamptz
)
language sql
stable
security invoker              -- runs as the caller, so RLS still applies
set search_path = public, pg_temp
as $$
  with resolved as (
    select
      p.client_id,
      entry_seconds(e.started_at, e.duration_seconds, p_now) as duration_seconds,
      round(entry_seconds(e.started_at, e.duration_seconds, p_now) / 3600.0, 2) as hours,
      e.started_at,
      resolve_rate(e.rate_override, p.hourly_rate, sc.hourly_rate, c.hourly_rate, s.default_hourly_rate) as rate
    from time_entries e
    left join projects      p  on p.id = e.project_id
    left join sub_clients   sc on sc.id = p.sub_client_id
    left join clients       c  on c.id = p.client_id
    left join user_settings s  on s.user_id = e.user_id
    where e.user_id      = p_user_id
      and e.invoice_id   is null      -- not yet billed
      and e.is_billable
      and not e.invoiced_elsewhere
  ),
  per_rate as (
    select
      r.client_id,
      r.rate,
      sum(r.duration_seconds)                                   as seconds,
      round(sum(r.hours) * r.rate, 2)                           as amount,
      count(*) filter (where r.rate is null)                    as unrated,
      min(r.started_at)                                         as oldest_at
    from resolved r
    group by r.client_id, r.rate
  )
  select
    b.client_id,
    cl.name,
    coalesce(cl.currency, st.currency),
    sum(b.seconds)::bigint,
    coalesce(sum(b.amount), 0),
    sum(b.unrated)::bigint,
    min(b.oldest_at)
  from per_rate b
  left join clients       cl on cl.id = b.client_id
  left join user_settings st on st.user_id = p_user_id
  group by b.client_id, cl.name, cl.currency, st.currency
  having sum(b.seconds) > 0
  order by 5 desc nulls last
$$;

-- The month's strip is keyed by who the work is for: a project's sub-client
-- when it has one, else its client (`specs/020-sub-clients/`, FR-009).
-- `unbilled_by_client` keeps grouping by `p.client_id`, who pays.
create or replace function revenue_by_client(
  p_user_id uuid,
  p_from    timestamptz,
  p_to      timestamptz,
  p_now     timestamptz default now()
)
returns table (
  client_id     uuid,
  client_name   text,
  currency      char(3),
  seconds       bigint,
  invoiced      numeric,
  unbilled      numeric,
  unrated_count bigint
)
language sql
stable
security invoker              -- runs as the caller, so RLS still applies
set search_path = public, pg_temp
as $$
  with resolved as (
    select
      p.client_id as payer_id,
      p.sub_client_id,
      entry_seconds(e.started_at, e.duration_seconds, p_now) as duration_seconds,
      round(entry_seconds(e.started_at, e.duration_seconds, p_now) / 3600.0, 2) as hours,
      e.invoice_id is not null as is_invoiced,
      resolve_rate(e.rate_override, p.hourly_rate, sc.hourly_rate, c.hourly_rate, s.default_hourly_rate) as rate
    from time_entries e
    left join projects      p  on p.id = e.project_id
    left join sub_clients   sc on sc.id = p.sub_client_id
    left join clients       c  on c.id = p.client_id
    left join user_settings s  on s.user_id = e.user_id
    left join invoices      i  on i.id = e.invoice_id
    where e.user_id    = p_user_id
      and e.is_billable
      and e.started_at >= p_from
      and e.started_at <  p_to
      and (e.invoice_id is null or i.status <> 'void')
  ),
  per_rate as (
    select
      r.payer_id,
      r.sub_client_id,
      r.rate,
      r.is_invoiced,
      sum(r.duration_seconds)                             as seconds,
      round(sum(r.hours) * r.rate, 2)                     as amount,
      count(*) filter (where r.rate is null)              as unrated
    from resolved r
    group by r.payer_id, r.sub_client_id, r.rate, r.is_invoiced
  )
  select
    coalesce(b.sub_client_id, b.payer_id),
    coalesce(sc.name, cl.name),
    -- The currency is the payer's: a sub-client has none.
    coalesce(cl.currency, st.currency),
    sum(b.seconds)::bigint,
    coalesce(sum(b.amount) filter (where b.is_invoiced), 0),
    coalesce(sum(b.amount) filter (where not b.is_invoiced), 0),
    sum(b.unrated)::bigint
  from per_rate b
  left join clients       cl on cl.id = b.payer_id
  left join sub_clients   sc on sc.id = b.sub_client_id
  left join user_settings st on st.user_id = p_user_id
  group by b.payer_id, b.sub_client_id, sc.name, cl.name, cl.currency, st.currency
  having sum(b.seconds) > 0
  order by coalesce(sum(b.amount), 0) desc nulls last
$$;

create or replace function revenue_by_day(
  p_user_id uuid,
  p_from    timestamptz,
  p_to      timestamptz,
  p_tz      text,
  p_now     timestamptz default now()
)
returns table (
  day     date,
  seconds bigint,
  amount  numeric
)
language sql
stable
security invoker              -- runs as the caller, so RLS still applies
set search_path = public, pg_temp
as $$
  with resolved as (
    select
      (e.started_at at time zone p_tz)::date as day,
      entry_seconds(e.started_at, e.duration_seconds, p_now) as duration_seconds,
      round(entry_seconds(e.started_at, e.duration_seconds, p_now) / 3600.0, 2) as hours,
      resolve_rate(e.rate_override, p.hourly_rate, sc.hourly_rate, c.hourly_rate, s.default_hourly_rate) as rate
    from time_entries e
    left join projects      p  on p.id = e.project_id
    left join sub_clients   sc on sc.id = p.sub_client_id
    left join clients       c  on c.id = p.client_id
    left join user_settings s  on s.user_id = e.user_id
    left join invoices      i  on i.id = e.invoice_id
    where e.user_id    = p_user_id
      and e.is_billable
      and e.started_at >= p_from
      and e.started_at <  p_to
      and (e.invoice_id is null or i.status <> 'void')
  ),
  per_rate as (
    select
      r.day,
      sum(r.duration_seconds) as seconds,
      -- A null rate yields a null amount, which `sum` then skips — so the
      -- seconds survive and the money does not invent a figure for them.
      case when r.rate is null then null
           else round(sum(r.hours) * r.rate, 2) end as amount
    from resolved r
    group by r.day, r.rate
  )
  select b.day, sum(b.seconds)::bigint, sum(b.amount)
  from per_rate b
  group by b.day
  order by b.day
$$;
