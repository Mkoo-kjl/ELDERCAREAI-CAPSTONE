/* eslint-disable @typescript-eslint/no-require-imports -- Jest factories need isolated native mocks. */
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react-native';
import {Text} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {PatientProvider,usePatientRoster} from '@/src/providers/PatientProvider';
import {HealthDataProvider,useHealthData} from '@/src/providers/HealthDataProvider';
import {PatientSelector} from '@/src/components/PatientSelector';
import ElderlySetupScreen from '@/app/setup/elderly';

type Row=Record<string,any>;
let mockRows:Record<string,Row[]>,mockDeferred=false;
const mockPending:(()=>void)[]=[],mockEvents:{table:string;callback:(payload:any)=>void}[]=[],mockWrites:{table:string;payload:Row;operation:string}[]=[];
let mockParams:Record<string,string>={};
const mockRoute={push:jest.fn(),replace:jest.fn(),back:jest.fn()};
jest.mock('expo-router',()=>({router:{push:(...args:any[])=>mockRoute.push(...args),replace:(...args:any[])=>mockRoute.replace(...args)},useRouter:()=>mockRoute,useLocalSearchParams:()=>mockParams,Redirect:()=>null}));
jest.mock('expo-crypto',()=>({randomUUID:()=> '00000000-0000-4000-8000-000000000099'}));
jest.mock('react-native-safe-area-context',()=>({useSafeAreaInsets:()=>({top:0,bottom:0,left:0,right:0})}));
jest.mock('@/src/providers/AuthProvider',()=>({useAuth:()=>({session:{user:{id:'caregiver'}},refreshOnboarding:async()=>null,onboarding:{wearable_status:'connected',wearable_provider:'galaxy_watch'}})}));
jest.mock('@/src/hooks/useGalaxyWatch',()=>({useGalaxyWatch:(id:string)=>({state:mockRows.wearable_live_state.find(row=>row.elderly_id===id)??null,error:null,reload:async()=>{},status:'Connected',heartRateFresh:true,gpsFresh:true})}));
jest.mock('@/src/components/ProfilePhotoPicker',()=>({ProfilePhotoPicker:()=>null}));
jest.mock('@/src/components/PickerModal',()=>({PickerModal:()=>null}));
jest.mock('@/src/components/SetupScaffold',()=>{const React=require('react'),{View}=require('react-native');return {SetupScaffold:({children}:any)=>React.createElement(View,null,children)};});
jest.mock('@/src/lib/supabase',()=>({supabase:{from:(table:string)=>{
  const filters:[string,unknown][]= [];let operation='read',payload:Row={};
  const result=()=>{
    if(operation==='insert'){mockRows[table]??=[];mockRows[table].push(payload);mockWrites.push({table,payload,operation});operation='read';}
    const data=(mockRows[table]??[]).filter(row=>filters.every(([key,value])=>row[key]===value));return {data,error:null};
  };
  const query:any={select:()=>query,order:()=>query,is:()=>query,not:()=>query,limit:()=>query,
    eq:(key:string,value:unknown)=>{filters.push([key,value]);return query;},
    insert:(value:Row)=>{operation='insert';payload=value;return query;},upsert:()=>Promise.resolve({data:null,error:null}),
    maybeSingle:async()=>({...result(),data:result().data[0]??null}),
    then:(resolve:any,reject:any)=>{
      const snapshot=result();
      return (mockDeferred&&table==='vital_sign_logs'&&filters.some(([key,value])=>key==='elderly_id'&&value==='patient-a')?new Promise(done=>mockPending.push(()=>done(snapshot))):Promise.resolve(snapshot)).then(resolve,reject);
    },
  };return query;
},channel:()=>{const channel:any={on:(_event:any,filter:any,callback:any)=>{mockEvents.push({table:filter.table,callback});return channel;},subscribe:()=>channel};return channel;},removeChannel:async()=>{}}}));

beforeEach(async()=>{
  await AsyncStorage.clear();mockParams={};mockPending.length=0;mockEvents.length=0;mockWrites.length=0;mockDeferred=false;
  mockRows={elderly_profiles:[{elderly_id:'patient-a',caregiver_id:'caregiver',full_name:'Maria',age:75},{elderly_id:'patient-b',caregiver_id:'caregiver',full_name:'Pedro',age:80},{elderly_id:'foreign',caregiver_id:'someone-else',full_name:'Foreign patient'}],
    wearable_devices:[{id:'watch-a',elderly_id:'patient-a',caregiver_id:'caregiver',device_name:'Galaxy Watch6',expires_at:'2030-01-01'},{id:'watch-b',elderly_id:'patient-b',caregiver_id:'caregiver',device_name:'Galaxy Watch4',expires_at:'2030-01-01'}],
    wearable_live_state:[],vital_sign_logs:[{id:'sleep-a',elderly_id:'patient-a',source:'galaxy_watch',is_superseded:false,recorded_at:new Date().toISOString(),sleep_hours:8},{id:'sleep-b',elderly_id:'patient-b',source:'galaxy_watch',is_superseded:false,recorded_at:new Date().toISOString(),sleep_hours:6}]};
});
function Probe(){
  const roster=usePatientRoster()!,health=useHealthData();
  return <><Text testID="active-patient">{health.elderly?.full_name??'Loading'}</Text><Text>{health.vital?.sleep_hours??'--'} hours</Text><Text>{roster.watches.length} watches</Text>
    <Text testID="patient-navigation">{roster.navigation?.href??'None'}</Text>
    <Text>{roster.states.find(row=>row.elderly_id==='patient-b')?.latitude??'No second fix'}</Text><PatientSelector patient={health.elderly} carousel/></>;
}
async function show(){await render(<PatientProvider><HealthDataProvider><Probe/></HealthDataProvider></PatientProvider>);await waitFor(()=>expect(screen.getByTestId('active-patient')).toHaveTextContent('Maria'));}

test('arrows select the second patient and restore only their own saved vitals',async()=>{
  await show();await waitFor(()=>expect(screen.getByText('8 hours')).toBeTruthy());expect(screen.getByText('2 watches')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Next patient'));
  await waitFor(()=>expect(screen.getByText('6 hours')).toBeTruthy());expect(screen.getByTestId('active-patient')).toHaveTextContent('Pedro');expect(screen.queryByText('8 hours')).toBeNull();
  expect(await AsyncStorage.getItem('eldercare:selected-patient:caregiver')).toBe('patient-b');
  await fireEvent.press(screen.getByLabelText('Previous patient'));await waitFor(()=>expect(screen.getByText('8 hours')).toBeTruthy());
});

test('a swipe settles on one measured-width card and changes the patient without navigation',async()=>{
  await show();
  const viewport=screen.getByTestId('patient-carousel-viewport');
  expect(screen.queryByTestId('patient-carousel')).toBeNull();
  await fireEvent(viewport,'layout',{nativeEvent:{layout:{width:327,height:176}}});
  const carousel=screen.getByTestId('patient-carousel');
  expect(screen.getByTestId('patient-page:patient-a')).toHaveStyle({width:327,flexShrink:0});
  expect(screen.getByTestId('patient-page:patient-b',{includeHiddenElements:true})).toHaveStyle({width:327,flexShrink:0});
  await fireEvent(carousel,'scrollBeginDrag',{nativeEvent:{contentOffset:{x:0,y:0}}});
  await fireEvent(carousel,'momentumScrollEnd',{nativeEvent:{contentOffset:{x:327,y:0}}});
  expect(screen.getByTestId('active-patient')).toHaveTextContent('Pedro');
  expect(screen.getByTestId('patient-carousel')).toBe(carousel);
  expect(screen.getByTestId('patient-navigation')).toHaveTextContent('None');
  await fireEvent(viewport,'layout',{nativeEvent:{layout:{width:356,height:176}}});
  expect(screen.getByTestId('patient-page:patient-b')).toHaveStyle({width:356});
  expect(screen.getByTestId('patient-carousel').props.contentOffset).toEqual({x:356,y:0});
});

test('a saved selection is restored per caregiver and foreign patient preferences are rejected',async()=>{
  await AsyncStorage.setItem('eldercare:selected-patient:caregiver','patient-b');
  await render(<PatientProvider><HealthDataProvider><Probe/></HealthDataProvider></PatientProvider>);
  await waitFor(()=>expect(screen.getByTestId('active-patient')).toHaveTextContent('Pedro'));expect(screen.queryByText('Foreign patient')).toBeNull();
});

test('a delayed first-patient history response cannot replace the second patient’s history',async()=>{
  mockDeferred=true;await show();await waitFor(()=>expect(mockPending.length).toBeGreaterThan(0));
  mockDeferred=false;await fireEvent.press(screen.getByLabelText('Next patient'));await waitFor(()=>expect(screen.getByText('6 hours')).toBeTruthy());
  await act(async()=>{mockPending.splice(0).forEach(resolve=>resolve());});
  expect(screen.getByTestId('active-patient')).toHaveTextContent('Pedro');expect(screen.queryByText('8 hours')).toBeNull();
});

test('a second watch location updates the roster without changing the selected patient',async()=>{
  await show();const event=mockEvents.find(item=>item.table==='wearable_live_state')!;
  await act(async()=>event.callback({eventType:'UPDATE',new:{elderly_id:'patient-b',device_id:'watch-b',latitude:10.31,received_at:new Date().toISOString()}}));
  expect(screen.getByText('10.31')).toBeTruthy();expect(screen.getByTestId('active-patient')).toHaveTextContent('Maria');
  await act(async()=>event.callback({eventType:'UPDATE',new:{elderly_id:'foreign',device_id:'unknown',latitude:99}}));
  expect(screen.queryByText('99')).toBeNull();
});

test('a mismatched watch and an older update cannot move the other patient’s marker',async()=>{
  await show();const event=mockEvents.find(item=>item.table==='wearable_live_state')!;
  const received_at=new Date().toISOString();
  await act(async()=>event.callback({eventType:'UPDATE',new:{elderly_id:'patient-b',device_id:'watch-b',latitude:10.31,received_at}}));
  await act(async()=>event.callback({eventType:'UPDATE',new:{elderly_id:'patient-b',device_id:'watch-a',latitude:99,received_at}}));
  await act(async()=>event.callback({eventType:'UPDATE',new:{elderly_id:'patient-b',device_id:'watch-b',latitude:98,received_at:'2020-01-01T00:00:00Z'}}));
  expect(screen.getByText('10.31')).toBeTruthy();expect(screen.queryByText('99')).toBeNull();expect(screen.queryByText('98')).toBeNull();
  expect(screen.getByTestId('active-patient')).toHaveTextContent('Maria');
});

test('Add patient starts blank and inserts a separate profile while preserving existing patients',async()=>{
  mockParams={mode:'add'};
  await render(<PatientProvider><ElderlySetupScreen/></PatientProvider>);
  expect(screen.getByLabelText('Full name').props.value).toBe('');
  for(const [label,value] of [['Full name','Patient Three'],['Age','72'],['Weight (kg)','65'],['Height (cm)','160'],['Emergency contact name','Family contact'],['Emergency contact phone','09171234567']])await fireEvent.changeText(screen.getByLabelText(label),value);
  await fireEvent.press(screen.getByText('Female'));await fireEvent.press(screen.getByText('O+'));await fireEvent.press(screen.getByText('Save profile'));
  await waitFor(()=>expect(mockWrites.some(write=>write.table==='elderly_profiles')).toBe(true));
  expect(mockRows.elderly_profiles.filter(row=>row.caregiver_id==='caregiver')).toHaveLength(3);
  expect(mockRows.elderly_profiles.find(row=>row.elderly_id==='patient-a')!.full_name).toBe('Maria');
  expect(mockWrites[0].payload.elderly_id).toBe('00000000-0000-4000-8000-000000000099');
});
