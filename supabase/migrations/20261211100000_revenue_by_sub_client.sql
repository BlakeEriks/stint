-- The month's strip is keyed by who the work is for: a project's sub-client
-- when it has one, else its client (`specs/020-sub-clients/`, FR-009).
-- `unbilled_by_client` keeps grouping by `p.client_id`, who pays.
--
-- The columns keep their names and types, so `create or replace` keeps the
-- grant `00000000000031_live_running_entry.sql` made.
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
      resolve_rate(e.rate_override, p.hourly_rate, c.hourly_rate, s.default_hourly_rate) as rate
    from time_entries e
    left join projects      p on p.id = e.project_id
    left join clients       c on c.id = p.client_id
    left join user_settings s on s.user_id = e.user_id
    left join invoices      i on i.id = e.invoice_id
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
