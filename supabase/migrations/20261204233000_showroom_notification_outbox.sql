-- Atomic booking + notification queue for the existing native booking flow.
-- No historical bookings are enqueued, and other providers are unaffected.
create table if not exists public.showroom_notification_outbox (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  state text not null default 'queued' check (state in ('queued','sending','retry','sent','failed','uncertain','skipped')),
  attempts integer not null default 0,
  pending_targets text[] not null default array['primary','copy']::text[],
  failed_targets text[] not null default '{}',
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  claim_token uuid,
  last_error text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.showroom_notification_outbox enable row level security;
revoke all on public.showroom_notification_outbox from public, anon, authenticated;
grant select, insert, update on public.showroom_notification_outbox to service_role;
create index if not exists showroom_notification_due_idx on public.showroom_notification_outbox(next_attempt_at)
  where state in ('queued','retry');

create or replace function public.create_showroom_booking_with_notification(
  p_full_name text, p_email text, p_phone text, p_project text, p_need text, p_service_date date, p_slot text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare result jsonb;
begin
  result := public.create_booking_request(p_full_name,p_email,p_phone,p_project,p_need,p_service_date,p_slot);
  if result->>'ok' = 'true' then
    insert into public.showroom_notification_outbox(booking_id)
    values ((result->>'booking_id')::uuid) on conflict (booking_id) do nothing;
  end if;
  return result;
end;
$$;
revoke all on function public.create_showroom_booking_with_notification(text,text,text,text,text,date,text)
  from public, anon, authenticated;
grant execute on function public.create_showroom_booking_with_notification(text,text,text,text,text,date,text) to service_role;

create or replace function public.claim_showroom_notifications(p_booking_id uuid default null, p_limit integer default 3)
returns setof public.showroom_notification_outbox language sql security invoker set search_path = '' as $$
  with due as (
    select j.booking_id
    from public.showroom_notification_outbox j
    join public.bookings b on b.id=j.booking_id
    where j.state in ('queued','retry') and j.next_attempt_at <= now() and j.attempts < 3
      and b.provider='gaspardnz' and b.status='requested'
      and coalesce(b.metadata->>'internal_test','') <> 'true'
      and (p_booking_id is null or j.booking_id=p_booking_id)
    order by j.next_attempt_at
    limit greatest(1,least(p_limit,3))
    for update of j skip locked
  )
  update public.showroom_notification_outbox j
  set state='sending', attempts=j.attempts+1, claim_token=gen_random_uuid(),
      lease_until=now()+interval '5 minutes', updated_at=now()
  from due where j.booking_id=due.booking_id returning j.*;
$$;
revoke all on function public.claim_showroom_notifications(uuid,integer) from public, anon, authenticated;
grant execute on function public.claim_showroom_notifications(uuid,integer) to service_role;
