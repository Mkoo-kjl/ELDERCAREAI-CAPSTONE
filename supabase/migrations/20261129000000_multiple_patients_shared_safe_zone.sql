-- Reuse existing patient, device, history and safe-zone tables. No new tables.
-- Remove only a legacy one-patient-per-caregiver uniqueness restriction, if present.
do $$ declare item record; begin
  for item in select c.conname from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
    where c.conrelid='public.elderly_profiles'::regclass and c.contype='u' and cardinality(c.conkey)=1 and a.attname='caregiver_id'
  loop execute format('alter table public.elderly_profiles drop constraint %I',item.conname); end loop;
end $$;

create or replace function public.claim_galaxy_watch(p_code_hash text,p_token_hash text,p_device_name text,p_request_key text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare pairing public.galaxy_watch_pairings; device_id uuid; attempt_count integer;
begin
  insert into public.galaxy_watch_attempts(request_key) values(p_request_key)
    on conflict(request_key) do update set attempts=case when galaxy_watch_attempts.window_start<now()-interval '10 minutes' then 1 else galaxy_watch_attempts.attempts+1 end,
      window_start=case when galaxy_watch_attempts.window_start<now()-interval '10 minutes' then now() else galaxy_watch_attempts.window_start end returning attempts into attempt_count;
  if attempt_count>10 then return null; end if;
  select * into pairing from public.galaxy_watch_pairings where code_hash=p_code_hash and expires_at>now() for update;
  if not found then return null; end if;
  if not exists(select 1 from public.elderly_profiles e join public.user_access a on a.user_id=e.caregiver_id
    where e.elderly_id=pairing.elderly_id and e.caregiver_id=pairing.caregiver_id and a.role='caregiver' and a.status='active') then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(pairing.caregiver_id::text,0));
  update public.wearable_devices set revoked_at=now() where elderly_id=pairing.elderly_id and revoked_at is null;
  delete from public.wearable_live_state where elderly_id=pairing.elderly_id;
  insert into public.wearable_devices(caregiver_id,elderly_id,token_hash,device_name)
    values(pairing.caregiver_id,pairing.elderly_id,p_token_hash,p_device_name) returning id into device_id;
  delete from public.galaxy_watch_pairings where code_hash=p_code_hash;
  update public.onboarding_progress set wearable_provider='galaxy_watch',wearable_status='connected',
    paired_device_count=(select count(*) from public.wearable_devices d where d.caregiver_id=pairing.caregiver_id and d.revoked_at is null and d.expires_at>now()),
    wearable_completed_at=coalesce(wearable_completed_at,now()),updated_at=now() where user_id=pairing.caregiver_id;
  delete from public.galaxy_watch_attempts where window_start<now()-interval '1 day';
  delete from public.galaxy_watch_pairings where expires_at<now();
  return device_id;
end $$;
revoke all on function public.claim_galaxy_watch(text,text,text,text) from public,anon,authenticated;
grant execute on function public.claim_galaxy_watch(text,text,text,text) to service_role;

-- One logical caregiver safe zone, mirrored into the existing per-patient rows so
-- the existing evaluator can retain independent boundary state and exit alerts.
create or replace function public.save_patient_safe_zone(p_elderly uuid,p_name text,p_latitude float8,p_longitude float8,p_radius integer,p_enabled boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare saved public.patient_safe_zones; zone_revision uuid:=gen_random_uuid();
begin
  if not public.is_active_caregiver() or not exists(select 1 from public.elderly_profiles where elderly_id=p_elderly and caregiver_id=auth.uid()) then raise exception 'Patient access denied'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 80 or p_latitude is null or p_longitude is null or p_radius is null or p_enabled is null
    or not(p_latitude between -90 and 90 and p_longitude between -180 and 180 and p_radius between 10 and 5000) then raise exception 'Choose a valid name, center and radius (10–5000 meters)'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
  insert into public.patient_safe_zones(elderly_id,caregiver_id,name,latitude,longitude,radius_m,enabled,revision)
    select elderly_id,caregiver_id,btrim(p_name),p_latitude,p_longitude,p_radius,p_enabled,zone_revision from public.elderly_profiles where caregiver_id=auth.uid()
    on conflict(elderly_id) do update set name=excluded.name,latitude=excluded.latitude,longitude=excluded.longitude,radius_m=excluded.radius_m,
      enabled=excluded.enabled,caregiver_id=excluded.caregiver_id,revision=excluded.revision,updated_at=now();
  delete from public.patient_safe_zone_state where elderly_id in(select elderly_id from public.elderly_profiles where caregiver_id=auth.uid());
  insert into public.patient_safe_zone_state(elderly_id) select elderly_id from public.elderly_profiles where caregiver_id=auth.uid();
  select * into saved from public.patient_safe_zones where elderly_id=p_elderly;
  return to_jsonb(saved);
end $$;
revoke all on function public.save_patient_safe_zone(uuid,text,float8,float8,integer,boolean) from public,anon;
grant execute on function public.save_patient_safe_zone(uuid,text,float8,float8,integer,boolean) to authenticated;

create function public.inherit_caregiver_safe_zone() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare shared public.patient_safe_zones;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.caregiver_id::text,0));
  select z.* into shared from public.patient_safe_zones z join public.elderly_profiles e on e.elderly_id=z.elderly_id
    where z.caregiver_id=new.caregiver_id order by e.created_at,e.elderly_id limit 1;
  if found then
    insert into public.patient_safe_zones(elderly_id,caregiver_id,name,latitude,longitude,radius_m,enabled,revision)
      values(new.elderly_id,new.caregiver_id,shared.name,shared.latitude,shared.longitude,shared.radius_m,shared.enabled,shared.revision) on conflict do nothing;
    insert into public.patient_safe_zone_state(elderly_id) values(new.elderly_id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.inherit_caregiver_safe_zone() from public,anon,authenticated;
create trigger inherit_caregiver_safe_zone after insert on public.elderly_profiles for each row execute function public.inherit_caregiver_safe_zone();

-- Keep the earliest patient's saved boundary as the caregiver's shared boundary.
with boundaries as (
  select distinct on(z.caregiver_id) z.* from public.patient_safe_zones z join public.elderly_profiles e on e.elderly_id=z.elderly_id order by z.caregiver_id,e.created_at,e.elderly_id
)
insert into public.patient_safe_zones(elderly_id,caregiver_id,name,latitude,longitude,radius_m,enabled,revision)
  select e.elderly_id,e.caregiver_id,z.name,z.latitude,z.longitude,z.radius_m,z.enabled,z.revision from public.elderly_profiles e join boundaries z on z.caregiver_id=e.caregiver_id
  on conflict(elderly_id) do update set name=excluded.name,latitude=excluded.latitude,longitude=excluded.longitude,radius_m=excluded.radius_m,enabled=excluded.enabled,revision=excluded.revision;
insert into public.patient_safe_zone_state(elderly_id) select elderly_id from public.patient_safe_zones on conflict do nothing;

create function public.guard_patient_health_source() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.caregiver_id::text||':'||new.source_device_id,0));
  if exists(select 1 from public.samsung_health_links where caregiver_id=new.caregiver_id and source_device_id=new.source_device_id and elderly_id<>new.elderly_id) then
    raise exception 'This Health history watch is already linked to another patient' using errcode='23505';
  end if;
  return new;
end $$;
revoke all on function public.guard_patient_health_source() from public,anon,authenticated;
create trigger guard_patient_health_source before insert or update of caregiver_id,source_device_id on public.samsung_health_links for each row execute function public.guard_patient_health_source();

create function public.stamp_care_notification_patient() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.elderly_id is not null then new.data:=coalesce(new.data,'{}'::jsonb)||jsonb_build_object('elderly_id',new.elderly_id); end if;
  return new;
end $$;
revoke all on function public.stamp_care_notification_patient() from public,anon,authenticated;
create trigger stamp_care_notification_patient before insert or update of data,elderly_id on public.caregiver_notifications for each row execute function public.stamp_care_notification_patient();
update public.caregiver_notifications set data=coalesce(data,'{}'::jsonb)||jsonb_build_object('elderly_id',elderly_id) where elderly_id is not null and data->>'elderly_id' is distinct from elderly_id::text;
