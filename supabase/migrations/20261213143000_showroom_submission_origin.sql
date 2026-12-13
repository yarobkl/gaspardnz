-- Keep the existing RPC for already deployed versions and record attribution
-- in the same transaction as the lead, booking and notification outbox.
create or replace function public.create_attributed_showroom_booking(
  p_full_name text, p_email text, p_phone text, p_project text, p_need text,
  p_service_date date, p_slot text, p_origin text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  result jsonb;
  origin text := case when p_origin in ('ios', 'android', 'web') then p_origin else null end;
begin
  result := public.create_showroom_booking_with_notification(
    p_full_name, p_email, p_phone, p_project, p_need, p_service_date, p_slot
  );
  if result->>'ok' = 'true' and origin is not null then
    update public.bookings set metadata = coalesce(metadata, '{}'::jsonb) ||
      jsonb_build_object('submission_origin', origin)
      where id = (result->>'booking_id')::uuid;
    update public.leads set metadata = coalesce(metadata, '{}'::jsonb) ||
      jsonb_build_object('submission_origin', origin)
      where id = (result->>'lead_id')::uuid;
  end if;
  return result;
end;
$$;
revoke all on function public.create_attributed_showroom_booking(text,text,text,text,text,date,text,text)
  from public, anon, authenticated;
grant execute on function public.create_attributed_showroom_booking(text,text,text,text,text,date,text,text) to service_role;
