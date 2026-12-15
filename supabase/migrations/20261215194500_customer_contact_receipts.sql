-- Separate acknowledgment queue, without backfill. Requires an intentional
-- activation: Vault gnz_customer_contact_receipts_enabled = 'true'.
create table public.customer_contact_receipt_outbox (
  lead_id uuid primary key references public.leads(id) on delete cascade,
  recipient text,
  first_name text check (char_length(first_name) <= 80),
  state text not null default 'queued' check (state in ('queued','sending','retry','accepted','failed','uncertain','skipped')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  claim_token uuid,
  provider_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.customer_contact_receipt_outbox enable row level security;
revoke all on public.customer_contact_receipt_outbox from public, anon, authenticated;
grant select, update on public.customer_contact_receipt_outbox to service_role;
create index customer_contact_receipt_due_idx on public.customer_contact_receipt_outbox(next_attempt_at)
  where state in ('queued','retry');

create function private.enqueue_customer_contact_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name='gnz_customer_contact_receipts_enabled'
    and decrypted_secret='true') then return new; end if;
  -- Both eligible direct forms persist the explicit given-name field as full_name.
  insert into public.customer_contact_receipt_outbox(lead_id,recipient,first_name)
  select l.id, btrim(l.email),
    case when char_length(btrim(l.full_name)) <= 80 then nullif(btrim(l.full_name),'') end
  from public.leads l where l.id=new.lead_id
    and coalesce(l.metadata->>'internal_test','') <> 'true'
    -- Partner contacts retain their own acknowledgement flow.
    and l.request_type='whatsapp_contact'
    and coalesce(l.metadata->>'entry_point','') in ('parler_a_gaspard','parler_a_gaspard_ios')
    and length(btrim(l.email)) <= 254
    and btrim(l.email) ~ '^[^[:space:]<>,@]+@[^[:space:]<>,@]+\.[^[:space:]<>,@]+$'
  on conflict do nothing;
  return new;
end; $$;
revoke all on function private.enqueue_customer_contact_receipt() from public, anon, authenticated;
create trigger enqueue_customer_contact_receipt after insert on public.client_request_mail_outbox
  for each row execute function private.enqueue_customer_contact_receipt();

create function public.claim_customer_contact_receipts(p_lead_id uuid default null)
returns setof public.customer_contact_receipt_outbox language sql security invoker set search_path = '' as $$
  with expired as (
    update public.customer_contact_receipt_outbox
    set state='uncertain', recipient=null, first_name=null, claim_token=null, lease_until=null, updated_at=now()
    where (p_lead_id is null or lead_id=p_lead_id)
      and (
        (state in ('queued','retry') and created_at <= now()-interval '2 hours')
        or (state='sending' and lease_until <= now()
            and (attempts >= 3 or created_at <= now()-interval '2 hours'))
      )
  ), ready as (
    select lead_id from public.customer_contact_receipt_outbox
    where (p_lead_id is null or lead_id=p_lead_id)
      and created_at > now()-interval '2 hours' and attempts < 3
      and ((state in ('queued','retry') and next_attempt_at <= now()) or (state='sending' and lease_until <= now()))
    order by next_attempt_at limit (case when p_lead_id is null then 3 else 1 end) for update skip locked
  )
  update public.customer_contact_receipt_outbox q
    set state='sending', attempts=q.attempts+1, claim_token=gen_random_uuid(),
        lease_until=now()+interval '3 minutes',updated_at=now()
    from ready where q.lead_id=ready.lead_id returning q.*;
$$;
revoke all on function public.claim_customer_contact_receipts(uuid) from public, anon, authenticated;
grant execute on function public.claim_customer_contact_receipts(uuid) to service_role;

-- Extend the current scheduled wake so customer retries remain independent.
create or replace function private.wake_client_request_mail(p_lead_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare token text;
begin
  if p_lead_id is null and not exists (
    select 1 from public.client_request_mail_outbox
    where (state in ('queued','retry') and next_attempt_at <= now()) or (state='sending' and lease_until <= now())
    union all
    select 1 from public.customer_contact_receipt_outbox
    where (state in ('queued','retry') and next_attempt_at <= now()) or (state='sending' and lease_until <= now())
  ) then return; end if;
  select decrypted_secret into token from vault.decrypted_secrets where name='gnz_client_request_mail_token' limit 1;
  if token is null or length(token) < 32 then return; end if;
  perform net.http_post(
    url := 'https://gaspardnz.style/api/booking?route=contact-mail-worker',
    body := jsonb_build_object('lead_id', p_lead_id),
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || token),
    timeout_milliseconds := 20000
  );
exception when others then
  raise warning 'Client request email dispatch deferred';
end; $$;
