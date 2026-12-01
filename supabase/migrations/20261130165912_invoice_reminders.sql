-- Reminder emails (#784): once a day, `GET /api/v1/cron/reminders` emails
-- each account about a period that is ready to invoice or an invoice that
-- has turned overdue, once per item.
--
-- `invoice_reminders` is the one setting that turns them all off.
--
-- `private.reminders_sent` is how an item is never sent twice: a reminder
-- is claimed here before it is sent, and a second run finds the claim. It is
-- in `private`, as the sign-in throttle is: no role but its owner is granted
-- it and RLS is on with no policy, so only the functions below reach it, and
-- only `service_role` may call them.

alter table user_settings
  add column invoice_reminders boolean not null default true;

create table private.reminders_sent (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('due', 'overdue')),
  -- The invoice's id, or `<client id>:<period start>`.
  ref text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, kind, ref)
);
create index reminders_sent_by_time on private.reminders_sent (sent_at);
alter table private.reminders_sent enable row level security;

-- Every account with reminders on, and the address it signs in with.
create function public.reminder_recipients()
returns table (user_id uuid, email text)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select u.id, u.email::text
  from auth.users u
  join user_settings s on s.user_id = u.id
  where s.invoice_reminders and u.email is not null
  order by u.id;
$$;

-- `claimed` when this reminder may be sent now, `sent` when it already
-- was, `limit` when `p_limit` reminders went out in the last 24 hours, which
-- keeps the rest of Resend's daily allowance for sign-in mail. The lock
-- keeps two runs from both counting one under the limit.
create function public.claim_reminder(
  p_user_id uuid, p_kind text, p_ref text, p_limit int
)
returns table (outcome text)
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtext('reminders'));
  if exists (
    select 1 from private.reminders_sent r
    where r.user_id = p_user_id and r.kind = p_kind and r.ref = p_ref
  ) then
    return query select 'sent';
    return;
  end if;
  if (
    select count(*) from private.reminders_sent r
    where r.sent_at > now() - interval '24 hours'
  ) >= p_limit then
    return query select 'limit';
    return;
  end if;
  insert into private.reminders_sent (user_id, kind, ref)
    values (p_user_id, p_kind, p_ref);
  return query select 'claimed';
end;
$$;

-- A send that failed gives its claim back, so the next run tries again.
create function public.release_reminder(
  p_user_id uuid, p_kind text, p_ref text
)
returns table (released boolean)
language sql security definer
set search_path = public, pg_temp
as $$
  with gone as (
    delete from private.reminders_sent r
    where r.user_id = p_user_id and r.kind = p_kind and r.ref = p_ref
    returning 1
  )
  select exists (select 1 from gone);
$$;

revoke all on function public.reminder_recipients()
  from public, anon, authenticated;
revoke all on function public.claim_reminder(uuid, text, text, int)
  from public, anon, authenticated;
revoke all on function public.release_reminder(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.reminder_recipients() to service_role;
grant execute on function public.claim_reminder(uuid, text, text, int)
  to service_role;
grant execute on function public.release_reminder(uuid, text, text)
  to service_role;

-- The job reads each account's inbox rows as `service_role`
-- (`loadDueRows()`), which holds no grant on these unless one is given:
-- new tables are not exposed automatically (`00000000000004_api_grants.sql`).
-- Read only; every read names its account, since `service_role` bypasses RLS.
grant select on user_settings, clients, projects, time_entries, invoices
  to service_role;
grant execute on function unbilled_by_client(uuid, timestamptz),
  entry_seconds(timestamptz, integer, timestamptz),
  resolve_rate(numeric, numeric, numeric, numeric)
  to service_role;
