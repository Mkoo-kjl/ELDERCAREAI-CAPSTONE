-- Both directions use the first fresh point. Returns remain informational;
-- only an outside transition creates a health warning. No new tables.
create or replace function public.evaluate_watch_safe_zone() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare zone public.patient_safe_zones; previous public.patient_safe_zone_state; target text; distance float8;
  event_id uuid; alert_id uuid; patient text; headline text; copy text; h float8;
begin
  if not exists(select 1 from public.wearable_devices d where d.id=new.device_id and d.elderly_id=new.elderly_id
    and d.revoked_at is null and d.expires_at>now()) then return new; end if;
  select z.* into zone from public.patient_safe_zones z
    join public.elderly_profiles e on e.elderly_id=z.elderly_id and e.caregiver_id=z.caregiver_id
    join public.user_access u on u.user_id=z.caregiver_id and u.role='caregiver' and u.status='active'
    where z.elderly_id=new.elderly_id and z.enabled for update of z;
  if not found then return new; end if;
  insert into public.patient_safe_zone_state(elderly_id) values(new.elderly_id) on conflict do nothing;
  select * into previous from public.patient_safe_zone_state where elderly_id=new.elderly_id for update;
  if new.measured_at>now()+interval '10 seconds' or new.location_source not in ('watch_gps','fused','network')
    or new.measured_at<=coalesce(previous.last_point_at,'-infinity') then return new; end if;
  update public.patient_safe_zone_state set last_point_at=new.measured_at,checked_at=now() where elderly_id=new.elderly_id;
  if new.accuracy_m is null or new.accuracy_m<0 or new.accuracy_m>2000 or new.measured_at<now()-interval '90 seconds'
    or not exists(select 1 from public.wearable_live_state s where s.device_id=new.device_id and s.elderly_id=new.elderly_id
      and s.monitoring and s.status_at>now()-interval '2 minutes') then
    update public.patient_safe_zone_state set candidate=null,candidate_count=0,candidate_since=null,
      last_check='Waiting for fresh location with usable accuracy' where elderly_id=new.elderly_id;
    return new;
  end if;
  h:=sin(radians(new.latitude-zone.latitude)/2)^2+cos(radians(zone.latitude))*cos(radians(new.latitude))*sin(radians(new.longitude-zone.longitude)/2)^2;
  distance:=6371000*2*atan2(sqrt(greatest(0,least(1,h))),sqrt(greatest(0,1-h)));
  target:=case when distance>zone.radius_m then 'outside' else 'inside' end;
  if previous.device_id is distinct from new.device_id then previous.status:='unknown'; end if;
  update public.patient_safe_zone_state set device_id=new.device_id,last_fix_at=new.measured_at,distance_m=distance,
    last_latitude=new.latitude,last_longitude=new.longitude,last_accuracy_m=new.accuracy_m,last_source=new.location_source,
    candidate=target,candidate_count=1,candidate_since=new.measured_at,status=target,
    confirmed_at=case when previous.status is distinct from target then new.measured_at else confirmed_at end,
    last_check='Location estimate '||target||' safe zone; immediate boundary checks'
    where elderly_id=new.elderly_id;
  if target=previous.status then return new; end if;
  -- Initial inside setup is not a return. A real outside-to-inside transition is.
  if target='inside' and previous.status<>'outside' then return new; end if;
  select full_name into patient from public.elderly_profiles where elderly_id=new.elderly_id;
  headline:=patient||case when target='outside' then ' · Outside safe zone: ' else ' · Back inside safe zone: ' end||zone.name;
  copy:=patient||case when target='outside' then ' has a location estimate outside ' else ' is back inside ' end||zone.name
    ||' safe zone based on the latest location estimate. Distance from center: '||round(distance)::text||' m; radius: '||zone.radius_m::text||' m. Source: '
    ||case new.location_source when 'watch_gps' then 'watch satellite GPS' when 'fused' then 'fused location (may use paired phone)' else 'network location' end
    ||'; reported accuracy +/-'||round(new.accuracy_m)::text||' m. Alerts use the first fresh point on either side of the circle, without an accuracy buffer or confirmation delay. Location drift may cause alerts. Check the person and their actual position.';
  if target='outside' then
    insert into public.health_alerts(elderly_id,alert_type,severity,title,message,ai_generated)
      values(new.elderly_id,'safe_zone_exit','warning',headline,copy,false) returning id into alert_id;
    update public.patient_safe_zone_state set last_alert_id=alert_id where elderly_id=new.elderly_id;
  end if;
  insert into public.safe_zone_events(elderly_id,zone_revision,zone_name,direction,distance_m,accuracy_m,measured_at,alert_id)
    values(new.elderly_id,zone.revision,zone.name,target,distance,new.accuracy_m,new.measured_at,alert_id) returning id into event_id;
  insert into public.caregiver_notifications(caregiver_id,elderly_id,alert_id,notification_type,title,body,data,channel,delivery_status,event_key)
    values(zone.caregiver_id,new.elderly_id,alert_id,case when target='outside' then 'health_alert' else 'system' end,headline,copy,
      jsonb_build_object('elderly_id',new.elderly_id,'device_id',new.device_id,'care_kind',case when target='outside' then 'vital' else 'system' end,
        'url','/location','zone_revision',zone.revision,'zone_direction',target,'safe_zone_event_id',event_id,
        'measured_at',new.measured_at,'location_source',new.location_source,'accuracy_m',new.accuracy_m,
        'estimated_crossing',true,'accuracy_checked',false,'boundary_mode','immediate_both_directions'),
      'in_app','sent','safe-zone:'||event_id) on conflict(caregiver_id,event_key) where event_key is not null do nothing;
  return new;
end $$;
revoke all on function public.evaluate_watch_safe_zone() from public,anon,authenticated;
