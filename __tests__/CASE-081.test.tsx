import {act,render} from '@testing-library/react-native';

import {Alert,AppState,Vibration} from 'react-native';

import {WatchCareObserver} from '@/src/components/WatchCareObserver';
import {stopCareNoticeSound} from '@/src/lib/care-notice-sound';

jest.mock('@/src/lib/watch-push',()=>({refreshCarePushRegistration:jest.fn().mockResolvedValue(false),isCarePushRegistered:jest.fn().mockResolvedValue(false)}));

let mockEvent:(value:any)=>void;

let mockLocalEvent:(value:any)=>void;

const mockAudio={seekTo:jest.fn().mockResolvedValue(undefined),play:jest.fn(),pause:jest.fn(),loop:false};

jest.mock('expo-audio',()=>({useAudioPlayer:()=>mockAudio,setAudioModeAsync:jest.fn().mockResolvedValue(undefined)}));

jest.mock('expo-notifications',()=>({addPushTokenListener:()=>({remove:jest.fn()}),addNotificationReceivedListener:(callback:any)=>{mockLocalEvent=callback;return {remove:jest.fn()};}}));

jest.mock('expo-router',()=>({router:{push:jest.fn()}}));

jest.mock('@react-native-async-storage/async-storage',()=>({__esModule:true,default:{getItem:jest.fn().mockResolvedValue(null),setItem:jest.fn().mockResolvedValue(undefined)}}));

jest.mock('@/src/providers/AuthProvider',()=>({useAuth:()=>({session:{user:{id:'caregiver'}}})}));

jest.mock('@/src/providers/HealthDataProvider',()=>({useHealthData:()=>({elderly:{elderly_id:'patient'}})}));

jest.mock('@/src/lib/supabase',()=>({supabase:{
  from:()=>{let related=false;const query:any={select:()=>query,eq:()=>query,gte:()=>query,order:()=>query,contains:()=>{related=true;return query;},limit:()=>Promise.resolve({data:related&&mockLinked?[{id:'linked-med'}]:[],error:null})};return query;},
  rpc:(...args:unknown[])=>mockClaim(...args),
  channel:()=>{const channel={on:(_event:any,_filter:any,callback:any)=>{mockEvent=callback;return channel;},subscribe:()=>channel};return channel;},removeChannel:jest.fn().mockResolvedValue(undefined),
}}));

let mockLinked=false;
const mockClaim=jest.fn().mockResolvedValue({data:true,error:null});

const notice={id:'notification-1',elderly_id:'patient',title:'Watch SOS',body:'Assistance requested',data:{watch_sos_id:'event-1'},sent_at:new Date().toISOString()};

beforeEach(()=>{notice.sent_at=new Date().toISOString();Object.defineProperty(AppState,'currentState',{value:'active',writable:true,configurable:true});jest.spyOn(Alert,'alert').mockImplementation(()=>{});jest.spyOn(Vibration,'vibrate').mockImplementation(()=>{});});

afterEach(()=>{stopCareNoticeSound();jest.restoreAllMocks();});

const local=(kind:'medication'|'appointment',id:string,date=Date.now())=>({date,request:{identifier:`${kind}:${id}`,content:{title:`${kind} reminder`,body:`Patient: ${id}`,data:{care_local_version:3,caregiver_id:'caregiver',elderly_id:'patient',care_kind:kind,entityId:id}}}});

test('new watch SOS alerts once and duplicate delivery is ignored',async()=>{
  await render(<WatchCareObserver/>);
  await act(async()=>{mockEvent({new:{...notice,sent_at:new Date().toISOString()}});await Promise.resolve();});
  expect(Alert.alert).toHaveBeenCalledTimes(1);expect(Vibration.vibrate).toHaveBeenCalled();expect(mockAudio.play).toHaveBeenCalled();
  await act(async()=>{mockEvent({new:{...notice,sent_at:new Date().toISOString()}});await Promise.resolve();});
  expect(Alert.alert).toHaveBeenCalledTimes(1);
});

test('unrelated notices and events delivered after cleanup cannot display an SOS',async()=>{
  const result=await render(<WatchCareObserver/>);const oldEvent=mockEvent;
  await act(async()=>{oldEvent({new:{...notice,data:{}}});});expect(Alert.alert).not.toHaveBeenCalled();
  await result.unmount();await act(async()=>{oldEvent({new:notice});});expect(Alert.alert).not.toHaveBeenCalled();
});

test('a newly saved vital warning sounds once without Firebase registration',async()=>{
  await render(<WatchCareObserver/>);
  const vital={...notice,id:'vital-notice',sent_at:new Date().toISOString(),title:'Heart rate above review threshold',data:{care_kind:'vital'}};
  await act(async()=>{mockEvent({new:vital});await Promise.resolve();});
  expect(Alert.alert).toHaveBeenCalledTimes(1);expect(mockAudio.play).toHaveBeenCalledTimes(1);
  expect(Alert.alert).toHaveBeenCalledWith(vital.title,vital.body,expect.any(Array),expect.objectContaining({cancelable:true}));
  await act(async()=>{mockEvent({new:vital});await Promise.resolve();});
  expect(Alert.alert).toHaveBeenCalledTimes(1);
});

test('stale vital notices and background Realtime events do not play foreground audio',async()=>{
  await render(<WatchCareObserver/>);
  await act(async()=>{mockEvent({new:{...notice,id:'old-vital',data:{care_kind:'vital'},sent_at:new Date(Date.now()-180000).toISOString()}});});
  Object.defineProperty(AppState,'currentState',{value:'background',writable:true,configurable:true});
  await act(async()=>{mockEvent({new:{...notice,id:'background-vital',data:{care_kind:'vital'}}});});
  expect(Alert.alert).not.toHaveBeenCalled();expect(mockAudio.play).not.toHaveBeenCalled();
});

test('threshold popup offers linked prescriptions only when that patient has an explicit medication link',async()=>{
  mockLinked=true;await render(<WatchCareObserver/>);
  await act(async()=>{mockEvent({new:{...notice,id:'linked-warning',sent_at:new Date().toISOString(),data:{care_kind:'vital',rule:'heart_high'}}});});
  const buttons=(Alert.alert as jest.Mock).mock.calls[0][2];
  expect(buttons.some((button:{text:string})=>button.text==='View linked medications')).toBe(true);
  mockLinked=false;
});

test('relogin does not replay an old unread SOS and a server-claimed event stays suppressed',async()=>{
  await render(<WatchCareObserver/>);
  await act(async()=>{mockEvent({new:{...notice,id:'old-login-sos',sent_at:new Date(Date.now()-60000).toISOString()}});});
  expect(Alert.alert).not.toHaveBeenCalled();
  mockClaim.mockResolvedValueOnce({data:false,error:null});
  await act(async()=>{mockEvent({new:{...notice,id:'already-presented',sent_at:new Date().toISOString()}});});
  expect(Alert.alert).not.toHaveBeenCalled();
});

test.each(['sos','vital'])('%s popup focus changes do not cut off the alert sound',async(kind)=>{
  const events=jest.spyOn(AppState,'addEventListener');
  // Android can blur the Activity as soon as a native Alert dialog opens.
  (Alert.alert as jest.Mock).mockImplementationOnce(()=>{
    events.mock.calls.filter(([event])=>event==='blur').forEach(([,callback])=>(callback as ()=>void)());
    events.mock.calls.filter(([event])=>event==='change').forEach(([,callback])=>callback('inactive'));
  });
  await render(<WatchCareObserver/>);
  await act(async()=>{mockEvent({new:{...notice,id:`${kind}-focus`,sent_at:new Date().toISOString(),data:{care_kind:kind}}});});
  expect(mockAudio.play).toHaveBeenCalledTimes(1);
  expect(mockAudio.pause).not.toHaveBeenCalled();expect(mockAudio.loop).toBe(true);
  await act(async()=>{(Alert.alert as jest.Mock).mock.calls[0][2][0].onPress();});
  expect(mockAudio.pause).toHaveBeenCalledTimes(1);expect(mockAudio.loop).toBe(false);
});

test('a real background transition stops the foreground alert, while incidental blur does not',async()=>{
  const events=jest.spyOn(AppState,'addEventListener');
  await render(<WatchCareObserver/>);
  await act(async()=>{mockEvent({new:{...notice,id:'background-stop',sent_at:new Date().toISOString(),data:{care_kind:'sos'}}});});
  await act(async()=>{events.mock.calls.filter(([event])=>event==='blur').forEach(([,callback])=>(callback as ()=>void)());});
  expect(mockAudio.pause).not.toHaveBeenCalled();
  const changes=events.mock.calls.filter(([event])=>event==='change').map(([,callback])=>callback);
  await act(async()=>{for(const change of changes)change('background');});
  expect(mockAudio.pause).toHaveBeenCalledTimes(1);expect(mockAudio.loop).toBe(false);
});

test.each([
  {kind:'sos',action:'View SOS'},
  {kind:'vital',action:'View alert'},
  {kind:'sos',action:'native close'},
])('$action acknowledges a $kind sound exactly once',async({kind,action})=>{
  await render(<WatchCareObserver/>);
  await act(async()=>{mockEvent({new:{...notice,id:'acknowledge',sent_at:new Date().toISOString(),data:{care_kind:kind}}});});
  const [, , buttons, options]=(Alert.alert as jest.Mock).mock.calls[0];
  await act(async()=>{if(action==='native close')options.onDismiss();else buttons.find((button:{text:string})=>button.text===action).onPress();});
  expect(mockAudio.pause).toHaveBeenCalledTimes(1);
  // Native onDismiss can follow a button callback; it must not stop audio twice.
  await act(async()=>options.onDismiss());
  expect(mockAudio.pause).toHaveBeenCalledTimes(1);expect(mockAudio.loop).toBe(false);
});

test('a medication queued behind SOS plays once instead of inheriting its repeating alarm',async()=>{
  jest.useFakeTimers();
  try{
    await render(<WatchCareObserver/>);
    await act(async()=>{
      mockEvent({new:{...notice,id:'sos-before-medication',sent_at:new Date().toISOString()}});
      mockLocalEvent(local('medication','after-sos'));
    });
    expect(Alert.alert).toHaveBeenCalledTimes(1);expect(mockAudio.loop).toBe(true);
    await act(async()=>{(Alert.alert as jest.Mock).mock.calls[0][2][0].onPress();jest.advanceTimersByTime(250);});
    expect(Alert.alert).toHaveBeenCalledTimes(2);expect(mockAudio.play).toHaveBeenCalledTimes(2);
    expect((Alert.alert as jest.Mock).mock.calls[1][0]).toBe('medication reminder');
    expect(mockAudio.loop).toBe(false);
  }finally{jest.useRealTimers();}
});
