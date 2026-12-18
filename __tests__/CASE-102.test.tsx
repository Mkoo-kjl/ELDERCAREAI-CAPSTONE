import {isSafeZoneReturnNotice,safeZoneAccuracyLimit,safeZoneGpsHint,safeZoneStatus,type SafeZone} from '@/src/lib/safe-zone';

const zone={enabled:true,radius_m:20} as SafeZone;
const now=Date.parse('2026-11-10T12:00:00Z');
test.each(['watch_gps'])('%s is eligible for a safe-zone check with fresh usable accuracy',location_source=>{
  expect(safeZoneGpsHint(zone,{location_source,accuracy_m:8,measured_at:new Date(now).toISOString()},true,now)).toBeNull();
});
test('safe-zone UI explains poor estimates, stale data, paused monitoring and confirmation',()=>{
  expect(safeZoneAccuracyLimit(20)).toBe(10);
  expect(safeZoneAccuracyLimit(200)).toBe(50);
  expect(safeZoneGpsHint(zone,{location_source:'fused',accuracy_m:500,measured_at:new Date(now).toISOString()},true,now)).toContain('500 m');
  expect(safeZoneGpsHint(zone,{location_source:'fused',accuracy_m:5,measured_at:new Date(now-120000).toISOString()},true,now)).toContain('too old');
  expect(safeZoneStatus(zone,null,now,false)).toBe('Monitoring paused');
  expect(safeZoneStatus(zone,null,now,true)).toBe('Waiting for location');
  expect(safeZoneStatus(zone,{elderly_id:'patient',status:'inside',last_fix_at:new Date(now).toISOString(),confirmed_at:null,distance_m:25,last_check:'Confirming outside position',candidate:'outside',candidate_count:2},now,true)).toBe('Confirming location');
});

test.each(['fused','network'])('%s explains immediate outside-point alerts and their uncertainty',location_source=>{
  expect(safeZoneGpsHint({...zone,radius_m:10},{location_source,accuracy_m:120,measured_at:new Date(now).toISOString()},true,now)).toContain('first fresh point outside the circle triggers an alert');
  expect(safeZoneGpsHint(zone,{location_source,accuracy_m:2001,measured_at:new Date(now).toISOString()},true,now)).toContain('valid reported accuracy');
});

test('an overlapping estimate is labelled uncertain instead of reusing a previous inside/outside label',()=>{
  expect(safeZoneStatus(zone,{elderly_id:'patient',status:'inside',last_fix_at:new Date(now).toISOString(),confirmed_at:null,distance_m:24,last_check:'Location uncertain; waiting for clearer readings'},now,true)).toBe('Location uncertain · checking');
});

test('only a scoped saved safe-zone return is accepted as a return notice',()=>{
  expect(isSafeZoneReturnNotice({care_kind:'system',zone_direction:'inside',safe_zone_event_id:'saved-event'})).toBe(true);
  expect(isSafeZoneReturnNotice({care_kind:'system'})).toBe(false);
  expect(isSafeZoneReturnNotice({care_kind:'system',zone_direction:'outside',safe_zone_event_id:'saved-event'})).toBe(false);
  expect(isSafeZoneReturnNotice(null)).toBe(false);
  expect(safeZoneGpsHint(zone,{location_source:'fused',accuracy_m:120,measured_at:new Date(now).toISOString()},true,now)).toContain('first point back inside triggers a return notification');
});
