import {render,waitFor} from '@testing-library/react-native';
import {CareScheduleObserver} from '@/src/components/CareScheduleObserver';
import {scheduleMedicationNotifications,scheduleAppointmentNotification} from '@/src/lib/notifications';
const mockFilters:{table:string;key:string;value:unknown}[]=[];
jest.mock('@/src/providers/AuthProvider',()=>({useAuth:()=>({session:{user:{id:'caregiver'}}})}));
jest.mock('@/src/providers/HealthDataProvider',()=>({useHealthData:()=>({elderly:{elderly_id:'patient-1',full_name:'Maria'}})}));
jest.mock('@/src/providers/PatientProvider',()=>({usePatientRoster:()=>({patients:[{elderly_id:'patient-1',full_name:'Maria'},{elderly_id:'patient-2',full_name:'Pedro'}]})}));
jest.mock('@/src/lib/watch-push',()=>({isCarePushRegistered:async()=>false}));
jest.mock('@/src/lib/notifications',()=>({hasNotificationPermission:async()=>true,cancelAllCareNotifications:jest.fn(),cancelCareNotifications:jest.fn(),scheduleMedicationNotifications:jest.fn().mockResolvedValue(undefined),scheduleAppointmentNotification:jest.fn().mockResolvedValue(undefined)}));
jest.mock('@/src/lib/supabase',()=>({supabase:{from:(table:string)=>{
  const q:any={select:()=>q,eq:(key:string,value:unknown)=>{mockFilters.push({table,key,value});return q;},then:(resolve:any)=>Promise.resolve({data:table==='medication_schedules'?[
    {id:'med-1',elderly_id:'patient-1',medication_name:'Medication One',is_active:true,times_of_day:['08:00']},
    {id:'med-2',elderly_id:'patient-2',medication_name:'Medication Two',is_active:true,times_of_day:['08:00']},
  ]:[{id:'visit-2',elderly_id:'patient-2',title:'Check-up',appointment_at:new Date(Date.now()+3600000).toISOString()}],error:null}).then(resolve)};return q;
},channel:()=>{const q:any={on:()=>q,subscribe:()=>q};return q;},removeChannel:async()=>{}}}));
test('opening Patient 1 restores reminders for both patients with the correct names and patient IDs',async()=>{
  await render(<CareScheduleObserver/>);
  await waitFor(()=>expect(scheduleMedicationNotifications).toHaveBeenCalledTimes(2));
  await waitFor(()=>expect(scheduleAppointmentNotification).toHaveBeenCalledTimes(1));
  expect(scheduleMedicationNotifications).toHaveBeenCalledWith(expect.objectContaining({id:'med-1',elderlyId:'patient-1',elderlyName:'Maria'}),false);
  expect(scheduleMedicationNotifications).toHaveBeenCalledWith(expect.objectContaining({id:'med-2',elderlyId:'patient-2',elderlyName:'Pedro'}),false);
  expect(scheduleAppointmentNotification).toHaveBeenCalledWith(expect.objectContaining({id:'visit-2',elderlyId:'patient-2',elderlyName:'Pedro'}),false);
  expect(mockFilters.filter(filter=>filter.key==='elderly_id')).toEqual([]);
});
