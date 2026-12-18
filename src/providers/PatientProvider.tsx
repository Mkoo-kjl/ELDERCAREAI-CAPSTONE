import {createContext,useCallback,useContext,useEffect,useRef,useState,type PropsWithChildren} from 'react';
import {AppState} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {supabase} from '@/src/lib/supabase';
import {useAuth} from './AuthProvider';
import type {ElderlyProfile} from './HealthDataProvider';
import type {WatchLiveState} from '@/src/lib/galaxy-watch';
import {ownsWatchState,newerWatchState} from '@/src/lib/patient-watch-state';

export type PatientWatch={id:string;elderly_id:string;device_name:string;expires_at:string;last_seen_at:string|null};
type Roster={owner:string|undefined;patients:ElderlyProfile[];watches:PatientWatch[];states:WatchLiveState[];selectedId:string|null};
type Value=Roster&{loading:boolean;error:string|null;selectedPatient:ElderlyProfile|null;refreshPatients:(preferredId?:string)=>Promise<void>;selectPatient:(id:string,href?:string|null)=>Promise<void>;navigation:{version:number;href:string}|null};
const Context=createContext<Value|null>(null);
const empty=(owner?:string):Roster=>({owner,patients:[],watches:[],states:[],selectedId:null});
export function PatientProvider({children}:PropsWithChildren){
  const {session}=useAuth(),user=session?.user.id;
  const owner=useRef(user);owner.current=user;
  const [roster,setRoster]=useState<Roster>(()=>empty(user)),[loading,setLoading]=useState(true),[error,setError]=useState<string|null>(null);
  const current=useRef(roster);current.current=roster;
  const [navigation,setNavigation]=useState<Value['navigation']>(null);
  const sequence=useRef(0);
  const invalidateRequests=useCallback(()=>{sequence.current++;},[]);
  const refreshPatients=useCallback(async(preferredId?:string)=>{
    if(!user)return;
    const request=++sequence.current;
    const [profiles,devices,live]=await Promise.all([
      supabase.from('elderly_profiles').select('*').eq('caregiver_id',user).order('created_at'),
      supabase.from('wearable_devices').select('id,elderly_id,device_name,expires_at,last_seen_at').eq('caregiver_id',user).is('revoked_at',null),
      supabase.from('wearable_live_state').select('*'),
    ]);
    if(owner.current!==user||request!==sequence.current)return;
    const failure=profiles.error??devices.error??live.error;if(failure)throw Error('Patient list could not refresh. Check your connection and try again.');
    const patients=(profiles.data??[]) as ElderlyProfile[],ids=new Set(patients.map(patient=>patient.elderly_id));
    if(preferredId&&!ids.has(preferredId))throw Error('This patient is not available under the signed-in caregiver.');
    const remembered=current.current.owner===user?current.current.selectedId:null;
    const saved=remembered??await AsyncStorage.getItem(`eldercare:selected-patient:${user}`).catch(()=>null);
    if(owner.current!==user||request!==sequence.current)return;
    const watches=((devices.data??[]) as PatientWatch[]).filter(device=>ids.has(device.elderly_id)&&Date.parse(device.expires_at)>Date.now());
    // A slow reconciliation query must not rewind a position received by Realtime.
    const states=new Map<string,WatchLiveState>();
    for(const state of [...((live.data??[]) as WatchLiveState[]),...current.current.states]){
      if(!ids.has(state.elderly_id)||!ownsWatchState(state,watches))continue;
      const prior=states.get(state.elderly_id);
      if(newerWatchState(state,prior))states.set(state.elderly_id,state);
    }
    const next:Roster={owner:user,patients,watches,states:[...states.values()],selectedId:preferredId??(saved&&ids.has(saved)?saved:patients[0]?.elderly_id??null)};
    current.current=next;setRoster(next);setError(null);setLoading(false);
  },[user]);
  const selectPatient=useCallback(async(id:string,href:string|null='/home')=>{
    if(!user||current.current.owner!==user||!current.current.patients.some(patient=>patient.elderly_id===id))throw Error('Choose a patient belonging to this caregiver.');
    const next={...current.current,selectedId:id};current.current=next;setRoster(next);
    if(href)setNavigation(value=>({version:(value?.version??0)+1,href}));
    await AsyncStorage.setItem(`eldercare:selected-patient:${user}`,id).catch(()=>undefined);
  },[user]);
  useEffect(()=>{
    current.current=empty(user);setRoster(empty(user));setLoading(Boolean(user));setError(null);setNavigation(null);
    let active=true;
    const load=()=>refreshPatients().catch(caught=>{if(active&&owner.current===user){setError(caught.message);setLoading(false);}});
    void load();
    if(!user)return()=>{active=false;invalidateRequests();};
    const channel=supabase.channel(`patient-roster:${user}:${Date.now()}`)
      .on('postgres_changes',{event:'*',schema:'public',table:'elderly_profiles',filter:`caregiver_id=eq.${user}`},()=>void load())
      .on('postgres_changes',{event:'*',schema:'public',table:'wearable_devices',filter:`caregiver_id=eq.${user}`},()=>void load())
      .on('postgres_changes',{event:'*',schema:'public',table:'wearable_live_state'},payload=>{
        if(!active||owner.current!==user)return;
        const state=payload.new as WatchLiveState;
        const id=payload.eventType==='DELETE'?(payload.old as WatchLiveState).elderly_id:state.elderly_id;
        if(!current.current.patients.some(patient=>patient.elderly_id===id))return;
        if(payload.eventType!=='DELETE'&&(!ownsWatchState(state,current.current.watches)||!newerWatchState(state,current.current.states.find(row=>row.elderly_id===id))))return;
        setRoster(previous=>{
          const next={...previous,states:payload.eventType==='DELETE'?previous.states.filter(row=>row.elderly_id!==id):[state,...previous.states.filter(row=>row.elderly_id!==id)]};current.current=next;return next;
        });
      }).subscribe();
    const resume=AppState.addEventListener('change',state=>{if(state==='active')void load();});
    const timer=setInterval(()=>{if(AppState.currentState==='active')void load();},5000);
    return()=>{active=false;invalidateRequests();resume.remove();clearInterval(timer);void supabase.removeChannel(channel);};
  },[user,refreshPatients,invalidateRequests]);
  const visible=roster.owner===user?roster:empty(user);
  return <Context.Provider value={{...visible,loading,error,refreshPatients,selectPatient,navigation,selectedPatient:visible.patients.find(patient=>patient.elderly_id===visible.selectedId)??null}}>{children}</Context.Provider>;
}
export function usePatientRoster(){return useContext(Context);}
