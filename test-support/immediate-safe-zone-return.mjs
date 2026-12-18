import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function testImmediateSafeZoneReturn(db,{caregiver,patient}){
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261210020000_immediate_safe_zone_return.sql',import.meta.url),'utf8'));
  const watches=(await db.query(`select d.id device_id,d.elderly_id,e.full_name from wearable_devices d join elderly_profiles e using(elderly_id)
    where d.caregiver_id=$1 and d.revoked_at is null and d.expires_at>now()`,[caregiver])).rows;
  const first=watches.find(d=>d.elderly_id===patient),second=watches.find(d=>d.elderly_id!==patient);assert.ok(first&&second);
  const state=async person=>(await db.query('select * from patient_safe_zone_state where elderly_id=$1',[person.elderly_id])).rows[0];
  const count=async person=>(await db.query('select count(*)::int n from safe_zone_events where elderly_id=$1',[person.elderly_id])).rows[0].n;
  let now=Date.now();
  const reset=async(radius=10,enabled=true)=>{
    await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[caregiver]);
    await db.exec('set role authenticated');await db.query("select save_patient_safe_zone($1,'Home',10,123,$2,$3)",[patient,radius,enabled]);
    await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");
    await db.query('delete from watch_location_points where device_id=any($1::uuid[])',[[first.device_id,second.device_id]]);
    await db.query('update wearable_live_state set monitoring=true,status_at=now() where elderly_id=any($1::uuid[])',[[first.elderly_id,second.elderly_id]]);now=Date.now();
  };
  const fix=(person,age,distance,source='fused')=>db.query(`insert into watch_location_points
    (elderly_id,device_id,latitude,longitude,accuracy_m,location_source,measured_at) values($1,$2,$3,123,120,$4,$5)`,
    [person.elderly_id,person.device_id,10+distance/111195,source,new Date(now-age*1000).toISOString()]);
  for(const person of [first,second])for(const source of ['watch_gps','fused','network'])for(const radius of [10,20,50]){
    await reset(radius);const baseline=await count(person),other=person===first?second:first,otherBaseline=await count(other);
    await fix(person,80,0,source);assert.equal((await state(person)).status,'inside');
    assert.equal(await count(person),baseline,'Initial inside setup does not invent a return event');
    await fix(person,79,radius+0.1,source);const outside=await state(person);assert.equal(outside.status,'outside');
    await fix(person,78,radius-0.1,source);const inside=await state(person);assert.equal(inside.status,'inside');
    assert.equal(inside.candidate_count,1,'Return needs only one inside point, without the former 10-second wait or inner margin');
    const events=(await db.query('select * from safe_zone_events where elderly_id=$1 and zone_revision=(select revision from patient_safe_zones where elderly_id=$1) order by measured_at desc limit 2',[person.elderly_id])).rows;
    assert.equal(events[0].direction,'inside');assert.equal(events[1].direction,'outside');assert.equal(events[0].alert_id,null);
    const notice=(await db.query("select * from caregiver_notifications where data->>'safe_zone_event_id'=$1",[events[0].id])).rows[0];
    assert.equal(notice.elderly_id,person.elderly_id);assert.equal(notice.data.elderly_id,person.elderly_id);assert.equal(notice.data.device_id,person.device_id);
    assert.equal(notice.notification_type,'system');assert.equal(notice.data.care_kind,'system');assert.equal(notice.data.zone_direction,'inside');
    assert.equal(notice.data.boundary_mode,'immediate_both_directions');assert.equal(notice.data.url,'/location');
    assert.equal(notice.title,`${person.full_name} · Back inside safe zone: Home`);assert.ok(notice.body.startsWith(`${person.full_name} is back inside`));
    assert.ok((await db.query('select id from care_push_jobs where notification_id=$1',[notice.id])).rows.length,'Return push is queued without the phone app');
    assert.equal((await db.query('select care_push_is_current($1) current',[notice.id])).rows[0].current,true);
    const exitNotice=(await db.query('select id from caregiver_notifications where alert_id=$1',[outside.last_alert_id])).rows[0];
    assert.equal((await db.query('select care_push_is_current($1) current',[exitNotice.id])).rows[0].current,false,'An obsolete outside warning must not arrive after the return');
    await fix(person,77,radius-0.2,source);await fix(person,76,0,source);assert.equal(await count(person),baseline+2,'Staying inside does not repeat the return');
    assert.equal(await count(other),otherBaseline);assert.equal((await state(other)).status,'unknown');
    await fix(person,75,radius+0.1,source);assert.equal((await state(person)).status,'outside');assert.equal(await count(person),baseline+3);
    assert.equal((await db.query('select care_push_is_current($1) current',[notice.id])).rows[0].current,false,'A return push is obsolete if the patient leaves again');
  }
  console.log('PASS both patients and GPS/fused/network: first inside point at 10/20/50 m immediately creates a named return, queues push, cancels obsolete exit, avoids duplicates and rearms the next exit');
  await reset();await fix(second,80,11);const before=await count(second);
  await fix(second,120,0);await fix(second,-600,0);assert.equal((await state(second)).status,'outside');assert.equal(await count(second),before);
  await db.query('update wearable_live_state set monitoring=false where elderly_id=$1',[second.elderly_id]);
  await fix(second,79,0);assert.equal((await state(second)).status,'outside');
  await reset(10,false);await fix(second,70,0);assert.equal((await state(second)).status,'unknown');
  console.log('PASS stale/future positions, paused monitoring and disabled zones cannot produce false return notifications');
}
