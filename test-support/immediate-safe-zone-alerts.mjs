import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Isolated PostgreSQL only. Never inject simulated positions into real accounts.
export async function testImmediateSafeZoneAlerts(db,{caregiver,patient}){
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261210010000_immediate_safe_zone_crossing.sql',import.meta.url),'utf8'));
  const watches=(await db.query(`select d.id device_id,d.elderly_id,e.full_name from wearable_devices d
    join elderly_profiles e using(elderly_id) where d.caregiver_id=$1 and d.revoked_at is null and d.expires_at>now()`,[caregiver])).rows;
  const evelyn=watches.find(d=>d.elderly_id===patient),rene=watches.find(d=>d.elderly_id!==patient);
  assert.ok(evelyn&&rene);
  const state=async person=>(await db.query('select * from patient_safe_zone_state where elderly_id=$1',[person.elderly_id])).rows[0];
  const eventCount=async person=>(await db.query('select count(*)::int n from safe_zone_events where elderly_id=$1',[person.elderly_id])).rows[0].n;
  let now=Date.now();
  const reset=async(radius=10,enabled=true)=>{
    await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[caregiver]);
    await db.exec('set role authenticated');await db.query("select save_patient_safe_zone($1,'Home',10,123,$2,$3)",[patient,radius,enabled]);
    await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");
    await db.query('delete from watch_location_points where device_id=any($1::uuid[])',[[evelyn.device_id,rene.device_id]]);
    await db.query('update wearable_live_state set monitoring=true,status_at=now() where elderly_id=any($1::uuid[])',[[evelyn.elderly_id,rene.elderly_id]]);
    now=Date.now();
  };
  const fix=(person,age,distance,accuracy=120,source='fused')=>db.query(`insert into watch_location_points
    (elderly_id,device_id,latitude,longitude,accuracy_m,location_source,measured_at) values($1,$2,$3,123,$4,$5,$6)`,
    [person.elderly_id,person.device_id,10+distance/111195,accuracy,source,new Date(now-age*1000).toISOString()]);
  const assertAlert=async person=>{
    const current=await state(person);assert.equal(current.status,'outside');
    assert.equal(current.candidate_count,1,'The first outside reading must alert');
    const notice=(await db.query('select * from caregiver_notifications where alert_id=$1',[current.last_alert_id])).rows[0];
    assert.equal(notice.elderly_id,person.elderly_id);assert.equal(notice.data.elderly_id,person.elderly_id);
    assert.equal(notice.data.device_id,person.device_id);assert.equal(notice.data.boundary_mode,'immediate_marker');
    assert.equal(notice.data.accuracy_checked,false);assert.equal(notice.data.url,'/location');
    assert.ok(notice.title.startsWith(person.full_name+' · '));assert.ok(notice.body.startsWith(person.full_name));
    assert.match(notice.body,/first fresh point/);assert.match(notice.body,/without an accuracy buffer/);
    assert.ok((await db.query('select id from care_push_jobs where notification_id=$1',[notice.id])).rows.length,'Background push is queued on the first outside reading');
    assert.equal((await db.query('select care_push_is_current($1) current',[notice.id])).rows[0].current,true);
    return notice;
  };
  for(const source of ['watch_gps','fused','network'])for(const radius of [10,20,50]){
    await reset(radius);
    const otherBefore=await eventCount(evelyn);
    await fix(rene,80,0,120,source);
    const before=await eventCount(rene),dispatches=(await db.query('select count(*)::int n from care_dispatch_requests')).rows[0].n;
    await fix(rene,79,radius+0.1,120,source);await assertAlert(rene);
    assert.equal(await eventCount(rene),before+1);assert.equal(await eventCount(evelyn),otherBefore);
    assert.ok((await db.query('select count(*)::int n from care_dispatch_requests')).rows[0].n>dispatches,'Immediate worker dispatch is requested without an open phone app');
    await fix(rene,78,radius+1,120,source);await fix(rene,77,radius+2,120,source);
    assert.equal(await eventCount(rene),before+1,'Continued outside positions do not spam repeated alerts');
  }
  console.log('PASS first point just outside 10/20/50 m circles immediately alerts for GPS/fused/network, even with +/-120 m accuracy; push queued and worker woken');

  for(const crossing of [evelyn,rene]){
    await reset();const other=crossing===evelyn?rene:evelyn,beforeOther=await eventCount(other);
    for(const age of [80,75,70])await fix(other,age,0,3,'watch_gps');
    await fix(crossing,69,500,5,'network');await assertAlert(crossing);
    assert.equal((await state(other)).status,'inside');assert.equal(await eventCount(other),beforeOther);
  }
  console.log('PASS either patient can trigger an immediate warning independently; large displayed jumps are not held by an exit filter');

  await reset();await fix(rene,80,11);const notice=await assertAlert(rene),outsideEvents=await eventCount(rene);
  for(const age of [75,70,65])await fix(rene,age,9.5);
  assert.equal((await state(rene)).status,'outside','Boundary jitter must not rearm an active warning');
  await fix(rene,60,0);await fix(rene,59,0);await fix(rene,58,0);
  assert.equal((await state(rene)).status,'outside','A brief inside reading must not rearm exits');
  await fix(rene,50,0);assert.equal((await state(rene)).status,'inside');
  assert.equal((await db.query('select care_push_is_current($1) current',[notice.id])).rows[0].current,false);
  await fix(rene,49,11);await assertAlert(rene);assert.equal(await eventCount(rene),outsideEvents+2);
  console.log('PASS one warning per excursion, sustained return cancels obsolete push, and the next outside point immediately alerts again');

  await reset();await fix(rene,120,500);await fix(rene,-600,500);
  assert.equal((await state(rene)).status,'unknown');
  await db.query('update wearable_live_state set monitoring=false where elderly_id=$1',[rene.elderly_id]);
  await fix(rene,80,500);assert.equal((await state(rene)).status,'unknown');
  await reset(10,false);await fix(rene,70,500);assert.equal((await state(rene)).status,'unknown');
  await reset();await db.query('update wearable_devices set revoked_at=now() where id=$1',[rene.device_id]);
  await fix(rene,60,500);assert.equal((await state(rene)).status,'unknown');
  await db.query('update wearable_devices set revoked_at=null where id=$1',[rene.device_id]);
  await assert.rejects(()=>db.query(`insert into watch_location_points(elderly_id,device_id,latitude,longitude,accuracy_m,location_source,measured_at)
    values($1,$2,10.001,123,5,'fused',now())`,[evelyn.elderly_id,rene.device_id]),/Watch does not belong/);
  console.log('PASS immediate alerts preserve stale/future, paused monitoring, disabled-zone, revoked-watch and patient ownership protections');
}
