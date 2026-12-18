import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
export async function testMultiplePatients(db,{caregiver,other,patient}){
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261129000000_multiple_patients_shared_safe_zone.sql',import.meta.url),'utf8'));
  const second=randomUUID(),third=randomUUID();
  await db.query('insert into elderly_profiles(elderly_id,caregiver_id,full_name) values($1,$2,$3)',[second,caregiver,'Second patient']);
  const asUser=async(user)=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated');};
  await asUser(other);
  await assert.rejects(()=>db.query("select save_patient_safe_zone($1,'Shared home',10,123,50,true)",[second]),/access denied/);
  await asUser(caregiver);
  await db.query("select save_patient_safe_zone($1,'Shared home',10,123,50,true)",[second]);
  const shared=(await db.query('select * from patient_safe_zones where caregiver_id=$1',[caregiver])).rows;
  assert.ok(shared.length>=2);assert.equal(new Set(shared.map(zone=>zone.revision)).size,1);
  assert.ok(shared.every(zone=>zone.name==='Shared home'&&zone.radius_m===50&&zone.latitude===10&&zone.longitude===123));
  await db.exec('reset role');
  await db.query('insert into elderly_profiles(elderly_id,caregiver_id,full_name) values($1,$2,$3)',[third,caregiver,'Third patient']);
  assert.equal((await db.query('select name from patient_safe_zones where elderly_id=$1',[third])).rows[0].name,'Shared home');
  assert.equal((await db.query('select status from patient_safe_zone_state where elderly_id=$1',[third])).rows[0].status,'unknown');
  const tokens=[`patient-one-${randomUUID()}`,`patient-two-${randomUUID()}`],devices=[];
  for(const [index,id] of [patient,second].entries()){
    const code=`code-${randomUUID()}`;
    await db.query("insert into galaxy_watch_pairings(code_hash,caregiver_id,elderly_id,expires_at) values($1,$2,$3,now()+interval '10 minutes')",[code,caregiver,id]);
    await db.exec('set role service_role');
    devices.push((await db.query('select claim_galaxy_watch($1,$2,$3,$4) id',[code,tokens[index],index?'Galaxy Watch4':'Galaxy Watch6',`request-${randomUUID()}`])).rows[0].id);
    await db.exec('reset role');
  }
  assert.ok(devices.every(Boolean));
  assert.equal((await db.query('select count(*)::int count from wearable_devices where id=any($1::uuid[]) and revoked_at is null',[devices])).rows[0].count,2);
  assert.ok((await db.query('select paired_device_count from onboarding_progress where user_id=$1',[caregiver])).rows[0].paired_device_count>=2);
  for(const [index,id] of [patient,second].entries()){
    const at=new Date().toISOString();
    await db.exec('set role service_role');
    const payload={upload_id:randomUUID(),captured_at:at,monitoring:true,samples:[{id:randomUUID(),metric:'heart_rate_bpm',value:index?88:76,measured_at:at}]};
    assert.equal((await db.query('select ingest_galaxy_watch($1,$2::jsonb) accepted',[tokens[index],JSON.stringify(payload)])).rows[0].accepted,true);
    await db.exec('reset role');
    assert.equal((await db.query('select heart_rate_bpm from wearable_live_state where elderly_id=$1',[id])).rows[0].heart_rate_bpm,index?88:76);
  }
  // The selected dashboard patient is intentionally absent from every server query.
  // Both watches evaluate the same boundary with independent state and alerts.
  const now=Date.now();
  for(const [index,id] of [patient,second].entries()){
    for(const seconds of [-35,-25,-15,-5])await db.query('insert into watch_location_points(elderly_id,device_id,latitude,longitude,accuracy_m,location_source,measured_at) values($1,$2,10.002,123,5,$3,$4)',[id,devices[index],'watch_gps',new Date(now+seconds*1000).toISOString()]);
    const state=(await db.query('select status,last_alert_id from patient_safe_zone_state where elderly_id=$1',[id])).rows[0];
    assert.equal(state.status,'outside');assert.ok(state.last_alert_id);
    const notification=(await db.query('select id,data from caregiver_notifications where alert_id=$1',[state.last_alert_id])).rows[0];
    assert.equal(notification.data.elderly_id,id);assert.equal(notification.data.url,'/location');
    assert.ok((await db.query('select count(*)::int count from care_push_jobs where notification_id=$1',[notification.id])).rows[0].count>0);
  }
  await db.exec('set role service_role');
  const sos=(await db.query("select watch_care($1,'sos',$2::jsonb) result",[tokens[1],JSON.stringify({id:randomUUID()})])).rows[0].result;
  await db.exec('reset role');
  const savedSos=(await db.query('select elderly_id,data from caregiver_notifications where id=$1',[sos.notification_id])).rows[0];
  assert.equal(savedSos.elderly_id,second);assert.equal(savedSos.data.elderly_id,second);
  assert.ok((await db.query('select count(*)::int count from care_push_jobs where notification_id=$1',[sos.notification_id])).rows[0].count>0);
  const highAt=new Date(Date.now()+1000).toISOString();
  await db.exec('set role service_role');
  await db.query('select ingest_galaxy_watch($1,$2::jsonb)',[tokens[1],JSON.stringify({upload_id:randomUUID(),captured_at:highAt,monitoring:true,samples:[{id:randomUUID(),metric:'heart_rate_bpm',value:125,measured_at:highAt}]})]);
  await db.exec('reset role');
  const warning=(await db.query("select id,data from caregiver_notifications where elderly_id=$1 and data->>'rule'='heart_high' order by sent_at desc limit 1",[second])).rows[0];
  assert.ok(warning,'Patient 2 crossing above 110 BPM must save its own warning');assert.equal(warning.data.elderly_id,second);
  assert.ok((await db.query('select count(*)::int count from care_push_jobs where notification_id=$1',[warning.id])).rows[0].count>0);
  const reminderIds=[randomUUID(),randomUUID()],due=new Date();due.setUTCSeconds(0,0);
  const clock=due.toISOString().slice(11,16),day=due.toISOString().slice(0,10);
  for(const [index,id] of [patient,second].entries())await db.query("insert into medication_schedules(id,elderly_id,caregiver_id,medication_name,frequency,times_of_day,start_date,timezone,is_active,reminder_enabled) values($1,$2,$3,'Fixture only','Daily',$4,$5,'UTC',true,true)",[reminderIds[index],id,caregiver,[clock],day]);
  await db.exec('set role service_role');await db.query('select schedule_care_reminders($1)',[due.toISOString()]);await db.exec('reset role');
  for(const [index,id] of [patient,second].entries()){
    const reminder=(await db.query("select id,data from caregiver_notifications where data->>'schedule_id'=$1 order by sent_at desc limit 1",[reminderIds[index]])).rows[0];
    assert.ok(reminder);assert.equal(reminder.data.elderly_id,id);assert.ok((await db.query('select count(*)::int count from care_push_jobs where notification_id=$1',[reminder.id])).rows[0].count>0);
  }
  await db.query("insert into samsung_health_links(elderly_id,caregiver_id,source_device_id,source_name) values($1,$2,'multi-source','Watch6') on conflict(elderly_id) do update set source_device_id='multi-source'",[patient,caregiver]);
  await assert.rejects(()=>db.query("insert into samsung_health_links(elderly_id,caregiver_id,source_device_id,source_name) values($1,$2,'multi-source','Watch4')",[second,caregiver]),/already linked to another patient/);
  const notice=(await db.query("insert into caregiver_notifications(caregiver_id,elderly_id,notification_type,title,body,data) values($1,$2,'health_alert','Patient two warning','Fixture','{\"care_kind\":\"vital\"}') returning data",[caregiver,second])).rows[0];
  assert.equal(notice.data.elderly_id,second);
  console.log('PASS multiple watches upload separately; pairings preserve other watches; shared-zone exits, Patient 2 SOS/high BPM and simultaneous patients’ reminders queue caregiver pushes; foreign access and duplicate Health sources are rejected');
}
