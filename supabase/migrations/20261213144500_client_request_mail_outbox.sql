-- Only newly persisted, eligible form submissions. Install dormant:
-- no enqueues or requests until the dedicated secret exists in Vault.
create schema if not exists private;
create table if not exists public.client_request_mail_outbox (
  lead_id uuid primary key references public.leads(id) on delete cascade,
  state text not null default 'queued' check (state in ('queued','sending','retry','sent','failed','uncertain','skipped')),
  attempts integer not null default 0,
  pending_targets text[] not null default array['primary','copy']::text[],
  failed_targets text[] not null default '{}'::text[],
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  claim_token uuid,
  last_error text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.client_request_mail_outbox enable row level security;
revoke all on public.client_request_mail_outbox from public, anon, authenticated;
grant select, update on public.client_request_mail_outbox to service_role;
create index if not exists client_request_mail_due_idx on public.client_request_mail_outbox(next_attempt_at)
  where state in ('queued','retry');

create or replace function private.wake_client_request_mail(p_lead_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare token text;
begin
  if p_lead_id is null and not exists (
    select 1 from public.client_request_mail_outbox
    where (state in ('queued','retry') and next_attempt_at <= now()) or (state='sending' and lease_until <= now())
  ) then return; end if;
  select decrypted_secret into token from vault.decrypted_secrets where name='gnz_client_request_mail_token' limit 1;
  if token is null or length(token) < 32 then return; end if;
  -- Send just an opaque record ID, never the CRM row, phone or email.
  perform net.http_post(
    url := 'https://gaspardnz.style/api/booking?route=contact-mail-worker',
    body := jsonb_build_object('lead_id', p_lead_id),
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || token),
    timeout_milliseconds := 20000
  );
exception when others then
  -- Keep the committed outbox row for the scheduled worker; never log tokens.
  raise warning 'Client request email dispatch deferred';
end; $$;
revoke all on function private.wake_client_request_mail(uuid) from public, anon, authenticated;

create or replace function private.enqueue_client_request_mail()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.full_name is null or (new.email is null and new.phone is null)
    or coalesce(new.metadata->>'internal_test','') = 'true'
    or not (
      (coalesce(new.request_type,'') = 'whatsapp_contact' and
        coalesce(new.metadata->>'entry_point','') in ('parler_a_gaspard','parler_a_gaspard_ios'))
      or coalesce(new.request_type,'') = 'partner_application'
    ) then return new; end if;
  if not exists (select 1 from vault.decrypted_secrets where name='gnz_client_request_mail_token'
    and length(decrypted_secret) >= 32) then return new; end if;
  insert into public.client_request_mail_outbox(lead_id) values(new.id) on conflict do nothing;
  perform private.wake_client_request_mail(new.id);
  return new;
end; $$;
revoke all on function private.enqueue_client_request_mail() from public, anon, authenticated;
drop trigger if exists enqueue_client_request_mail on public.leads;
create trigger enqueue_client_request_mail after insert on public.leads
  for each row execute function private.enqueue_client_request_mail();

-- A referral is not complete until its partner_contacts row is stored.
create or replace function private.enqueue_partner_contact_mail()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.lead_id is null or not exists (
    select 1 from public.leads l where l.id=new.lead_id and l.request_type='partner_contact'
    and l.full_name is not null and (l.email is not null or l.phone is not null)
    and coalesce(l.metadata->>'internal_test','') <> 'true'
  ) or not exists (select 1 from vault.decrypted_secrets where name='gnz_client_request_mail_token'
    and length(decrypted_secret) >= 32) then return new; end if;
  insert into public.client_request_mail_outbox(lead_id) values(new.lead_id) on conflict do nothing;
  if found then perform private.wake_client_request_mail(new.lead_id); end if;
  return new;
end; $$;
revoke all on function private.enqueue_partner_contact_mail() from public, anon, authenticated;
drop trigger if exists enqueue_partner_contact_mail on public.partner_contacts;
create trigger enqueue_partner_contact_mail after insert on public.partner_contacts
  for each row execute function private.enqueue_partner_contact_mail();

create or replace function public.claim_client_request_mails(p_lead_id uuid default null)
returns setof public.client_request_mail_outbox language sql security invoker set search_path = '' as $$
  with stale as (
    update public.client_request_mail_outbox
    set state='uncertain', claim_token=null, lease_until=null, updated_at=now(),
        last_error='Tentative interrompue ; pas de renvoi automatique.'
    where state='sending' and lease_until <= now() and (p_lead_id is null or lead_id=p_lead_id)
  ), ready as (
    select lead_id from public.client_request_mail_outbox
    where state in ('queued','retry') and next_attempt_at <= now() and attempts < 3
      and (p_lead_id is null or lead_id=p_lead_id)
    order by next_attempt_at limit (case when p_lead_id is null then 3 else 1 end) for update skip locked
  )
  update public.client_request_mail_outbox q
    set state='sending', attempts=q.attempts+1, claim_token=gen_random_uuid(),
        lease_until=now()+interval '3 minutes',updated_at=now()
    from ready where q.lead_id=ready.lead_id returning q.*;
$$;
revoke all on function public.claim_client_request_mails(uuid) from public, anon, authenticated;
grant execute on function public.claim_client_request_mails(uuid) to service_role;

select cron.schedule('gnz-client-request-mail-retry', '*/5 * * * *', 'select private.wake_client_request_mail()');
