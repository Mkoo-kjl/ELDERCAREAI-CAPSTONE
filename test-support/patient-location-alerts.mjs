import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Runs only inside the isolated PGlite fixture, never against real patients.
export async function testPatientLocationAlerts(db,{caregiver,patient}){
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261210000000_patient_location_alert_accuracy.sql',import.meta.url),'utf8'));
  const people=(await db.query(`select e.elderly_id,d.id device_id from elderly_profiles e join wearable_devices d using(elderly_id)
    where e.caregiver_id=$1 and d.revoked_at is null and d.expires_at>now() order by e.elderly_id`,[caregiver])).rows;
  const first=people.find(p=>p.elderly_id===patient),second=people.find(p=>p.elderly_id!==patient);
  assert.ok(first&&second);
  await db.query("update elderly_profiles set full_name='Lola Evelyn' where elderly_id=$1",[first.elderly_id]);
  await db.query("update elderly_profiles set full_name='Lola Rene' where elderly_id=$1",[second.elderly_id]);
  const reset=async()=>{
    await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[caregiver]);
    await db.exec('set role authenticated');await db.query("select save_patient_safe_zone($1,'Home',10,123,10,true)",[patient]);
    await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");
    await db.query('delete from watch_location_points where device_id=any($1::uuid[])',[[first.device_id,second.device_id]]);
    await db.query('update wearable_live_state set monitoring=true,status_at=now() where elderly_id=any($1::uuid[])',[[first.elderly_id,second.elderly_id]]);
  };
  const state=async p=>(await db.query('select * from patient_safe_zone_state where elderly_id=$1',[p.elderly_id])).rows[0];
  const events=async p=>(await db.query('select count(*)::int n from safe_zone_events where elderly_id=$1',[p.elderly_id])).rows[0].n;
  let now=Date.now();
  const fix=(p,age,distance,accuracy=3,source='watch_gps')=>db.query(`insert into watch_location_points
    (elderly_id,device_id,latitude,longitude,accuracy_m,location_source,measured_at) values($1,$2,$3,123,$4,$5,$6)`,
    [p.elderly_id,p.device_id,10+distance/111195,accuracy,source,new Date(now-age*1000).toISOString()]);
  const checkNotice=async p=>{
    const s=await state(p);assert.equal(s.status,'outside');assert.equal(s.device_id,p.device_id);
    const n=(await db.query('select * from caregiver_notifications where alert_id=$1',[s.last_alert_id])).rows[0];
    assert.equal(n.elderly_id,p.elderly_id);assert.equal(n.data.elderly_id,p.elderly_id);assert.equal(n.data.device_id,p.device_id);
    assert.equal(n.data.accuracy_checked,true);assert.equal(n.data.url,'/location');
    const name=p===first?'Lola Evelyn':'Lola Rene';assert.ok(n.title.startsWith(`${name} · `));assert.ok(n.body.startsWith(name));
    const jobs=(await db.query('select id from care_push_jobs where notification_id=$1',[n.id])).rows;
    assert.ok(jobs.length,'A server-side push must be queued without a phone app connection');
    assert.equal((await db.query('select care_push_is_current($1) current',[n.id])).rows[0].current,true);
    return n;
  };
  // Reproduce the reported problem: Evelyn jitters 14 m away at +/-23 m while Rene exits.
  await reset();const priorEvelyn=await events(first);
  for(const age of [70,68,66,64])await fix(first,age,14,23,'fused');
  assert.equal((await state(first)).status,'unknown');assert.equal((await state(first)).candidate_count,0);
  assert.match((await state(first)).last_check,/Location uncertain/);
  await fix(second,65,40,5,'network');await fix(second,63,40,5,'network');
  await checkNotice(second);assert.equal(await events(first),priorEvelyn);
  console.log('PASS Rene exits while Evelyn jitters: only Rene receives a saved, named, patient-scoped warning and background push');

  for(const crossing of [first,second]){
    await reset();now=Date.now();const staying=crossing===first?second:first,before=await events(staying);
    for(const age of [80,75,70])await fix(staying,age,0);
    await fix(crossing,65,40,5,'fused');await fix(crossing,63,40,5,'network');
    await checkNotice(crossing);assert.equal((await state(staying)).status,'inside');assert.equal(await events(staying),before);
  }
  console.log('PASS both directions: either patient can exit independently while the other remains inside');

  for(const source of ['watch_gps','fused','network']){
    await reset();now=Date.now();const before=await events(second);
    for(const age of [80,75,70])await fix(second,age,0);
    for(const age of [65,63,61])await fix(second,age,14,5,source);
    assert.equal((await state(second)).status,'inside');assert.equal(await events(second),before);
    await fix(second,59,20,5,source);await fix(second,58,20,5,source);
    assert.equal((await state(second)).status,'inside','An outside burst under two seconds is not a confirmed exit');
    await fix(second,57,20,5,source);const n=await checkNotice(second),count=await events(second);
    await fix(second,55,20,5,source);assert.equal(await events(second),count,'No repeated warning while outside');
    await fix(second,120,0,3,source);await fix(second,-600,0,3,source);
    assert.equal(await events(second),count,'Stale/future positions cannot create a return or new exit');
    await fix(second,50,5,10,source);await fix(second,45,5,10,source);await fix(second,40,5,10,source);
    assert.equal((await state(second)).status,'outside','Uncertain returns do not rearm the exit');
    await fix(second,30,0,3,source);await fix(second,25,0,3,source);await fix(second,20,0,3,source);
    assert.equal((await state(second)).status,'inside');assert.equal((await db.query('select care_push_is_current($1) current',[n.id])).rows[0].current,false);
    await fix(second,15,40,5,source);await fix(second,13,40,5,source);await checkNotice(second);
    assert.equal(await events(second),count+2);
  }
  console.log('PASS GPS/fused/network confidence checks, debounce, duplicate suppression, uncertain returns, stale/future rejection and repeat exits');

  await reset();now=Date.now();
  await assert.rejects(()=>db.query('insert into watch_location_points(elderly_id,device_id,latitude,longitude,accuracy_m,location_source,measured_at) values($1,$2,10.001,123,3,\'watch_gps\',now())',[first.elderly_id,second.device_id]),/Watch does not belong/);
  await assert.rejects(()=>db.query('update wearable_live_state set device_id=$1 where elderly_id=$2',[second.device_id,first.elderly_id]),/Watch does not belong/);
  assert.equal((await state(first)).status,'unknown');assert.equal((await state(second)).status,'unknown');
  await db.query('update wearable_devices set revoked_at=now() where id=$1',[second.device_id]);
  await fix(second,10,100);await fix(second,8,100);assert.equal((await state(second)).status,'unknown');
  await db.query('update wearable_devices set revoked_at=null where id=$1',[second.device_id]);
  console.log('PASS invalid device/patient pairs rejected before saving; revoked watches cannot trigger patient warnings');
}
