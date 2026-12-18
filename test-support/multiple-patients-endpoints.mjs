import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import ts from 'typescript';
const caregiver='00000000-0000-4000-8000-000000000001',a='00000000-0000-4000-8000-000000000002',b='00000000-0000-4000-8000-000000000003',foreign='00000000-0000-4000-8000-000000000004';
const rows={user_access:[{user_id:caregiver,role:'caregiver',status:'active'}],elderly_profiles:[{elderly_id:a,caregiver_id:caregiver,full_name:'Maria'},{elderly_id:b,caregiver_id:caregiver,full_name:'Pedro'},{elderly_id:foreign,caregiver_id:foreign}],
  galaxy_watch_pairings:[{elderly_id:a,caregiver_id:caregiver,code_hash:'first-pending'}],wearable_devices:[{id:'watch-a',elderly_id:a,caregiver_id:caregiver,revoked_at:null,expires_at:'2030-01-01'},{id:'watch-b',elderly_id:b,caregiver_id:caregiver,revoked_at:null,expires_at:'2030-01-01'}],
  wearable_live_state:[{elderly_id:a,monitoring:true},{elderly_id:b,monitoring:true}],onboarding_progress:[{user_id:caregiver}],samsung_health_links:[{elderly_id:a,caregiver_id:caregiver,source_device_id:'source-a'}],ai_chatbot_sessions:[{id:'session-a',caregiver_id:caregiver,elderly_id:a}]};
const calls=[];
const client={auth:{getUser:async()=>({data:{user:{id:caregiver}},error:null})},from(table){
  const tests=[];let operation='read',value,limit=Infinity;
  const result=()=>{
    rows[table]??=[];const selected=rows[table].filter(row=>tests.every(test=>test(row))).slice(0,limit);
    if(operation==='delete')rows[table]=rows[table].filter(row=>!selected.includes(row));
    if(operation==='update')selected.forEach(row=>Object.assign(row,value));
    if(operation==='insert'||operation==='upsert')rows[table].push(value);
    return {data:selected,count:selected.length,error:null};
  };
  const q={select:()=>q,eq:(key,value)=>{tests.push(row=>row[key]===value);return q;},neq:(key,value)=>{tests.push(row=>row[key]!==value);return q;},is:(key,value)=>{tests.push(row=>row[key]===value);return q;},gt:(key,value)=>{tests.push(row=>row[key]>value);return q;},order:()=>q,limit:value=>{limit=value;return q;},
    insert:input=>{operation='insert';value=input;return q;},upsert:input=>{operation='upsert';value=input;return q;},update:input=>{operation='update';value=input;return q;},delete:()=>{operation='delete';return q;},maybeSingle:async()=>({...result(),data:result().data[0]??null}),then:(resolve,reject)=>Promise.resolve(result()).then(resolve,reject)};return q;
},rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='watch_vital_history')return {data:{scope:'all',timezone:'UTC',threshold:{metric:'heart_rate_bpm',value:100,comparison:'gte',count:0},metrics:{heart_rate_bpm:{count:2}}},error:null};
  return {data:name==='watch_vital_evidence'?[]:1,error:null};
}};
async function endpoint(file){
  let handler;const cache=new Map();
  async function prepare(filename){
    if(cache.has(filename))return;const source=await readFile(filename,'utf8');cache.set(filename,{exports:{}});
    for(const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g))if(match[1].startsWith('.'))await prepare(path.resolve(path.dirname(filename),match[1]));
    const module=cache.get(filename),code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    vm.runInNewContext(code,{module,exports:module.exports,require:id=>id.startsWith('npm:')?{createClient:()=>client}:cache.get(path.resolve(path.dirname(filename),id)).exports,
      Deno:{serve:fn=>{handler=fn;},env:{get:()=> 'fixture'}},crypto:webcrypto,TextEncoder,Response,Request,URL,console,fetch:()=>{throw Error('No external AI calls are allowed in this test');}},{filename});
  }
  await prepare(path.resolve(file));return async body=>{const response=await handler(new Request('https://fixture.test',{method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify(body)}));return {status:response.status,body:await response.json()};};
}
const watch=await endpoint('supabase/functions/galaxy-watch/index.ts');
assert.equal((await watch({action:'pair'})).status,400);
assert.equal((await watch({action:'pair',elderly_id:foreign})).status,400);
assert.equal((await watch({action:'pair',elderly_id:'------------------------------------'})).status,400);
const paired=await watch({action:'pair',elderly_id:b});assert.equal(paired.status,200);assert.match(paired.body.code,/^\d{8}$/);
assert.ok(rows.galaxy_watch_pairings.some(row=>row.elderly_id===a&&row.code_hash==='first-pending'));
assert.equal((await watch({action:'link_samsung_health',elderly_id:b,source_device_id:'source-a'})).status,409);
assert.equal((await watch({action:'import_samsung_health',elderly_id:b,source_device_id:'source-b',samples:[]})).status,200);
assert.equal(calls.find(call=>call.name==='import_samsung_health').args.p_elderly,b);
assert.equal((await watch({action:'disconnect',elderly_id:b})).status,200);
assert.equal(rows.wearable_devices[0].revoked_at,null);assert.ok(rows.wearable_devices[1].revoked_at);assert.equal(rows.onboarding_progress[0].paired_device_count,1);
const elle=await endpoint('supabase/functions/ai-care-assistant/index.ts');
const message='Did my patient reach at least 100 bpm?';
assert.equal((await elle({message})).status,400);
assert.equal((await elle({message,elderlyId:foreign})).status,403);
assert.equal((await elle({message,elderlyId:b,sessionId:'session-a'})).status,400);
const reply=await elle({message,elderlyId:b});assert.equal(reply.status,200);assert.equal(reply.body.model,'verified-database-history');
assert.equal(calls.find(call=>call.name==='watch_vital_history').args.p_elderly,b);
console.log('PASS authenticated endpoint patient selection, pairing isolation, per-patient disconnect/import, source ownership and Elle conversation boundaries');
