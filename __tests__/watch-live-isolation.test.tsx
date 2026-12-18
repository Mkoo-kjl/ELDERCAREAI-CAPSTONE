import {act,renderHook,waitFor} from '@testing-library/react-native';
import {useGalaxyWatch} from '@/src/hooks/useGalaxyWatch';

let mockPending:((value:unknown)=>void)|null=null;
const mockEvents:{patient:string;receive:(payload:any)=>void}[]=[];
const mockLive=(patient:string)=>({elderly_id:patient,device_id:`watch:${patient}`,monitoring:true,
  received_at:new Date().toISOString(),status_at:new Date().toISOString(),heart_rate_measured_at:new Date().toISOString(),heart_rate_bpm:patient==='Rene'?72:81});
jest.mock('@/src/lib/supabase',()=>({supabase:{
  from:()=>{let patient='';const q:any={select:()=>q,eq:(_field:string,value:string)=>{patient=value;return q;},
    maybeSingle:()=>patient==='Evelyn'?new Promise(resolve=>{mockPending=resolve;}):Promise.resolve({data:mockLive(patient),error:null})};return q;},
  channel:(name:string)=>{const patient=name.split(':')[1];const q:any={on:(_event:any,_filter:any,receive:any)=>{mockEvents.push({patient,receive});return q;},subscribe:()=>q};return q;},
  removeChannel:jest.fn().mockResolvedValue(undefined),
}}));
beforeEach(()=>{mockPending=null;mockEvents.length=0;});

test('switching to Rene fetches immediately while Evelyn’s request is pending; a late response cannot replace Rene',async()=>{
  const hook=await renderHook<ReturnType<typeof useGalaxyWatch>,{patient:string}>(({patient})=>useGalaxyWatch(patient,true),{initialProps:{patient:'Evelyn'}});
  await waitFor(()=>expect(mockPending).not.toBeNull());
  await hook.rerender({patient:'Rene'});
  await waitFor(()=>expect(hook.result.current.state?.elderly_id).toBe('Rene'));
  await act(async()=>{mockPending!({data:mockLive('Evelyn'),error:null});});
  expect(hook.result.current.state?.elderly_id).toBe('Rene');expect(hook.result.current.heartRateFresh).toBe(true);
  // Even a late callback from a removed channel must not erase the active stream.
  await act(async()=>{mockEvents.find(event=>event.patient==='Evelyn')!.receive({eventType:'UPDATE',new:mockLive('Evelyn')});});
  expect(hook.result.current.state?.elderly_id).toBe('Rene');
});

test('the active stream rejects another patient’s event and accepts its own next reading',async()=>{
  const hook=await renderHook(()=>useGalaxyWatch('Rene',true));
  await waitFor(()=>expect(hook.result.current.state?.heart_rate_bpm).toBe(72));
  const event=mockEvents.find(item=>item.patient==='Rene')!;
  await act(async()=>event.receive({eventType:'UPDATE',new:mockLive('Evelyn')}));
  expect(hook.result.current.state?.heart_rate_bpm).toBe(72);
  await act(async()=>event.receive({eventType:'UPDATE',new:{...mockLive('Rene'),heart_rate_bpm:75}}));
  expect(hook.result.current.state?.heart_rate_bpm).toBe(75);expect(hook.result.current.status).toBe('Live heart rate');
  await act(async()=>event.receive({eventType:'UPDATE',new:{...mockLive('Rene'),received_at:'2020-01-01T00:00:00Z',heart_rate_bpm:60}}));
  expect(hook.result.current.state?.heart_rate_bpm).toBe(75);
});
