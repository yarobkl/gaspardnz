-- La réception Cal.com ne doit jamais passer par le client public.
create or replace function public.ingest_calcom_booking(
  p_uid text, p_status text, p_event_at timestamptz, p_starts_at timestamptz, p_ends_at timestamptz,
  p_name text, p_email text, p_prior_uid text
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_booking public.bookings%rowtype;
  v_lead public.leads%rowtype;
  v_status public.bookings.status%type;
  v_lead_id uuid;
  v_booking_id uuid;
  v_notify boolean := false;
begin
  if p_uid is null or p_event_at is null or p_status is null or p_status not in ('requested','confirmed','cancelled') then
    raise exception 'Événement incomplet';
  end if;
  v_status := p_status;
  -- Ordre déterministe pour un report impliquant deux références.
  perform pg_advisory_xact_lock(hashtextextended('calcom:' || least(p_uid, coalesce(p_prior_uid, p_uid)), 0));
  if p_prior_uid is not null and p_prior_uid <> p_uid then
    perform pg_advisory_xact_lock(hashtextextended('calcom:' || greatest(p_uid, p_prior_uid), 0));
  end if;
  select * into v_booking from public.bookings where provider = 'calcom' and external_id = p_uid limit 1 for update;
  if v_booking.id is not null and coalesce((v_booking.metadata->>'calcom_event_at')::timestamptz, '-infinity'::timestamptz) >= p_event_at then
    return jsonb_build_object('booking_id', v_booking.id, 'notify', false);
  end if;
  if p_status = 'cancelled' then
    if v_booking.id is not null then
      update public.bookings set status = 'cancelled', updated_at = now(),
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('calcom_event_at', p_event_at)
      where id = v_booking.id;
    else
      -- Garde la trace d'une annulation reçue avant la création.
      insert into public.bookings (provider, external_id, status, starts_at, ends_at, title, source, metadata)
      values ('calcom', p_uid, 'cancelled', p_starts_at, p_ends_at, 'Rendez-vous Cal.com annulé', 'Cal.com', jsonb_build_object('calcom_event_at', p_event_at));
    end if;
    return jsonb_build_object('booking_id', v_booking.id, 'notify', false);
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at or nullif(p_email,'') is null then
    raise exception 'Rendez-vous incomplet';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('calcom-email:' || lower(p_email), 0));
  select * into v_lead from public.leads where lower(email) = lower(p_email) order by created_at desc limit 1 for update;
  if v_lead.id is null then
    insert into public.leads (full_name, email, request_type, source, channel, status)
    values (p_name, lower(p_email), 'Rendez-vous showroom', 'Cal.com', 'booking', 'appointment') returning id into v_lead_id;
  else
    v_lead_id := v_lead.id;
    update public.leads set status = 'appointment', updated_at = now()
      where id = v_lead_id and status not in ('client','lost','archived');
  end if;
  if p_prior_uid is not null and p_prior_uid <> p_uid then
    update public.bookings set status = 'cancelled', updated_at = now(),
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('calcom_event_at', p_event_at, 'calcom_replaced_by', p_uid)
      where provider = 'calcom' and external_id = p_prior_uid
        and coalesce((metadata->>'calcom_event_at')::timestamptz, '-infinity'::timestamptz) < p_event_at;
  end if;
  if v_booking.id is null then
    insert into public.bookings (lead_id, provider, external_id, status, starts_at, ends_at, title, source, metadata)
    values (v_lead_id, 'calcom', p_uid, v_status, p_starts_at, p_ends_at, 'Rendez-vous showroom', 'Cal.com',
      jsonb_build_object('calcom_event_at', p_event_at)) returning id into v_booking_id;
    v_notify := true;
  else
    v_booking_id := v_booking.id;
    v_notify := v_booking.status is distinct from v_status or v_booking.starts_at is distinct from p_starts_at;
    update public.bookings set lead_id = v_lead_id, status = v_status, starts_at = p_starts_at, ends_at = p_ends_at,
      updated_at = now(), metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('calcom_event_at', p_event_at)
      where id = v_booking_id;
  end if;
  return jsonb_build_object('booking_id', v_booking_id, 'notify', v_notify);
end;
$$;
revoke all on function public.ingest_calcom_booking(text,text,timestamptz,timestamptz,timestamptz,text,text,text) from public, anon, authenticated;
grant execute on function public.ingest_calcom_booking(text,text,timestamptz,timestamptz,timestamptz,text,text,text) to service_role;
