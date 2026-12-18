import {act,render} from '@testing-library/react-native';
import {Alert,AppState,Vibration} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {WatchCareObserver} from '@/src/components/WatchCareObserver';
import {stopCareNoticeSound} from '@/src/lib/care-notice-sound';
let mockEvent:(value:any)=>void,mockLocalEvent:(value:any)=>void,mockSelected='patient-1';
const mockSelect=jest.fn().mockResolvedValue(undefined),mockAudio={seekTo:jest.fn().mockResolvedValue(undefined),play:jest.fn(),pause:jest.fn(),loop:false};
jest.mock('expo-audio',()=>({useAudioPlayer:()=>mockAudio,setAudioModeAsync:jest.fn().mockResolvedValue(undefined)}));
jest.mock('expo-notifications',()=>({addPushTokenListener:()=>({remove:jest.fn()}),addNotificationReceivedListener:(callback:any)=>{mockLocalEvent=callback;return {remove:jest.fn()};}}));
jest.mock('expo-router',()=>({router:{push:jest.fn()}}));
jest.mock('@/src/lib/watch-push',()=>({refreshCarePushRegistration:jest.fn().mockResolvedValue(true),isCarePushRegistered:jest.fn().mockResolvedValue(true)}));
jest.mock('@/src/providers/AuthProvider',()=>({useAuth:()=>({session:{user:{id:'caregiver'}}})}));
jest.mock('@/src/providers/HealthDataProvider',()=>({useHealthData:()=>({elderly:{elderly_id:mockSelected}})}));
jest.mock('@/src/providers/PatientProvider',()=>({usePatientRoster:()=>({patients:[{elderly_id:'patient-1',full_name:'Maria'},{elderly_id:'patient-2',full_name:'Pedro'}],selectPatient:mockSelect})}));
jest.mock('@/src/lib/supabase',()=>({supabase:{
  from:()=>{const q:any={select:()=>q,eq:()=>q,gte:()=>q,order:()=>q,contains:()=>q,limit:async()=>({data:[],error:null})};return q;},
  rpc:async()=>({data:true,error:null}),channel:()=>{const q:any={on:(_event:any,_filter:any,callback:any)=>{mockEvent=callback;return q;},subscribe:()=>q};return q;},removeChannel:async()=>{},
}}));
beforeEach(async()=>{await AsyncStorage.clear();mockSelected='patient-1';Object.defineProperty(AppState,'currentState',{value:'active',writable:true,configurable:true});jest.spyOn(Alert,'alert').mockImplementation(()=>{});jest.spyOn(Vibration,'vibrate').mockImplementation(()=>{});});
afterEach(()=>{stopCareNoticeSound();jest.restoreAllMocks();});
const notice=(kind:string,patient='patient-2',id=kind)=>({id,title:`${kind} alert`,body:'Saved patient event',elderly_id:patient,sent_at:new Date().toISOString(),data:{care_kind:kind,url:kind==='sos'?'/alerts?tab=Emergency':kind==='vital'?'/alerts?tab=Alerts':`/care?tab=${kind==='medication'?'Medications':'Appointments'}`}});

test.each(['sos','vital','medication','appointment'])('Patient 2 %s sounds while Patient 1 remains selected, and View opens Patient 2',async kind=>{
  await render(<WatchCareObserver/>);
  await act(async()=>{mockEvent({new:notice(kind)});});
  expect(Alert.alert).toHaveBeenCalledTimes(1);expect(mockAudio.play).toHaveBeenCalledTimes(1);
  expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe(`Pedro · ${kind} alert`);expect(mockSelected).toBe('patient-1');
  await act(async()=>{(Alert.alert as jest.Mock).mock.calls[0][2].at(-1).onPress();});
  expect(mockSelect).toHaveBeenCalledWith('patient-2',notice(kind).data.url);
});
test('switching dashboard patients leaves an active SOS sounding and does not replay it',async()=>{
  const view=await render(<WatchCareObserver/>),event=notice('sos');
  await act(async()=>{mockEvent({new:event});});expect(mockAudio.loop).toBe(true);
  mockSelected='patient-2';await view.rerender(<WatchCareObserver/>);
  expect(mockAudio.pause).not.toHaveBeenCalled();
  await act(async()=>{mockEvent({new:event});});expect(Alert.alert).toHaveBeenCalledTimes(1);
});
test('simultaneous alerts from different patients queue separately; unrelated patients are ignored',async()=>{
  jest.useFakeTimers();try{
    await render(<WatchCareObserver/>);
    await act(async()=>{mockEvent({new:notice('vital','foreign','foreign')});mockEvent({new:notice('sos')});mockEvent({new:notice('vital','patient-1')});});
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    await act(async()=>{(Alert.alert as jest.Mock).mock.calls[0][2][0].onPress();jest.advanceTimersByTime(250);});
    expect(Alert.alert).toHaveBeenCalledTimes(2);expect((Alert.alert as jest.Mock).mock.calls[1][0]).toBe('Maria · vital alert');
  }finally{jest.useRealTimers();}
});
test('Patient 2 locally scheduled reminders are accepted without changing the dashboard selection',async()=>{
  await render(<WatchCareObserver/>);
  await act(async()=>mockLocalEvent({date:Date.now(),request:{identifier:'medication:second',content:{title:'Medication due',body:'Pedro’s scheduled dose',data:{care_local_version:3,caregiver_id:'caregiver',elderly_id:'patient-2',care_kind:'medication',entityId:'dose-2'}}}}));
  expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe('Pedro · Medication due');expect(mockSelected).toBe('patient-1');
});

test('a safe-zone warning keeps the crossing patient when another patient is selected',async()=>{
  await render(<WatchCareObserver/>);
  const event={...notice('vital'),title:'Pedro · Outside safe zone: Home',body:'Pedro was recorded outside Home.',data:{care_kind:'vital',url:'/location',elderly_id:'patient-2'}};
  await act(async()=>{mockEvent({new:event});});
  expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe('Pedro · Outside safe zone: Home');
  expect((Alert.alert as jest.Mock).mock.calls[0][1]).toContain('Pedro');
  await act(async()=>{(Alert.alert as jest.Mock).mock.calls[0][2].at(-1).onPress();});
  expect(mockSelect).toHaveBeenCalledWith('patient-2','/location');
});

test('missing or contradictory event patient IDs never fall back to the selected dashboard patient',async()=>{
  await render(<WatchCareObserver/>);
  await act(async()=>{
    mockEvent({new:{...notice('vital','patient-1','contradiction'),data:{care_kind:'vital',elderly_id:'patient-2',url:'/location'}}});
    mockEvent({new:{...notice('vital',undefined,'unidentified'),elderly_id:undefined}});
  });
  expect(Alert.alert).not.toHaveBeenCalled();
});

test('Patient 2 returning inside shows a named popup with one sound and View location while Patient 1 remains selected',async()=>{
  await render(<WatchCareObserver/>);
  const event={...notice('system'),title:'Pedro · Back inside safe zone: Home',body:'Pedro is back inside Home safe zone.',data:{care_kind:'system',url:'/location',zone_direction:'inside',safe_zone_event_id:'return-event',elderly_id:'patient-2'}};
  await act(async()=>{mockEvent({new:event});});
  expect(Alert.alert).toHaveBeenCalledTimes(1);expect(mockAudio.play).toHaveBeenCalledTimes(1);expect(mockAudio.loop).toBe(false);
  expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe(event.title);expect(mockSelected).toBe('patient-1');
  expect((Alert.alert as jest.Mock).mock.calls[0][2].at(-1).text).toBe('View location');
  await act(async()=>{mockEvent({new:event});});expect(Alert.alert).toHaveBeenCalledTimes(1);
  await act(async()=>{(Alert.alert as jest.Mock).mock.calls[0][2].at(-1).onPress();});
  expect(mockSelect).toHaveBeenCalledWith('patient-2','/location');
});

test('unrelated system notices, another patient’s return and stale returns do not create popups',async()=>{
  await render(<WatchCareObserver/>);
  await act(async()=>{
    mockEvent({new:notice('system')});
    mockEvent({new:{...notice('system','foreign','foreign-return'),data:{care_kind:'system',zone_direction:'inside',safe_zone_event_id:'event-foreign'}}});
    mockEvent({new:{...notice('system','patient-2','old-return'),sent_at:new Date(Date.now()-180000).toISOString(),data:{care_kind:'system',zone_direction:'inside',safe_zone_event_id:'old-event'}}});
  });
  expect(Alert.alert).not.toHaveBeenCalled();
});
