import {useEffect} from 'react';
import {AppState} from 'react-native';
import {useAuth} from '@/src/providers/AuthProvider';
import {useHealthData} from '@/src/providers/HealthDataProvider';
import {supabase} from '@/src/lib/supabase';
import {cancelAllCareNotifications,cancelCareNotifications,hasNotificationPermission,scheduleAppointmentNotification,scheduleMedicationNotifications} from '@/src/lib/notifications';
import {isCarePushRegistered} from '@/src/lib/watch-push';
import {medicationSelect,type MedicationRecord} from '@/src/lib/medication';
import {usePatientRoster} from '@/src/providers/PatientProvider';
export function CareScheduleObserver(){
  const {session}=useAuth();const {elderly}=useHealthData();const user=session?.user.id,patient=elderly?.elderly_id,name=elderly?.full_name;
  const roster=usePatientRoster(),patients=roster?.patients??(elderly?[elderly]:[]);
  const patientNames=JSON.stringify(patients.map(row=>[row.elderly_id,row.full_name]));
  useEffect(()=>{
    let active=true,loading=false;
    const restore=async()=>{
      if(!active||loading||!user||!patient||!name)return;loading=true;
      try{
        if(!await hasNotificationPermission())return;
        if(await isCarePushRegistered()){await cancelAllCareNotifications();return;}
        let medications=supabase.from('medication_schedules').select(medicationSelect).eq('caregiver_id',user);
        let appointments=supabase.from('appointments').select('id,elderly_id,title,appointment_at,doctor_name,location,notes,status').eq('caregiver_id',user);
        if(!roster){medications=medications.eq('elderly_id',patient);appointments=appointments.eq('elderly_id',patient);}
        const [meds,visits]=await Promise.all([medications,appointments]);
        if(!active||meds.error||visits.error)return;
        const names=new Map<string,string>(JSON.parse(patientNames));
        for(const med of (meds.data??[]) as MedicationRecord[]){if(!active)return;const id=med.elderly_id??patient,person=id?names.get(id):null;if(!id||!person)continue;if(!med.is_active||med.reminder_enabled===false)await cancelCareNotifications('medication',med.id);else await scheduleMedicationNotifications({caregiverId:user,elderlyId:id,id:med.id,medicationName:med.medication_name,dosage:med.dosage,frequency:med.frequency,timesOfDay:med.times_of_day??[],elderlyName:person,startDate:med.start_date,timezone:med.timezone,endDate:med.end_date,reminderEnabled:med.reminder_enabled},false);}
        for(const visit of visits.data??[]){if(!active)return;const id=visit.elderly_id??patient,person=names.get(id);if(!person)continue;if(['completed','cancelled','canceled'].includes(visit.status??'')||Date.parse(visit.appointment_at)<=Date.now())await cancelCareNotifications('appointment',visit.id);else await scheduleAppointmentNotification({caregiverId:user,elderlyId:id,id:visit.id,title:visit.title,appointmentAt:visit.appointment_at,elderlyName:person,doctorName:visit.doctor_name,location:visit.location,purpose:visit.notes},false);}
      }catch{/* Saved reminders remain visible in Care plan; retry on resume. */}finally{loading=false;}
    };
    void restore();const resume=AppState.addEventListener('change',state=>{if(state==='active')void restore();});
    const channel=user?supabase.channel(`care-schedules:${user}:${Date.now()}`).on('postgres_changes',{event:'*',schema:'public',table:'medication_schedules',filter:`caregiver_id=eq.${user}`},()=>void restore()).on('postgres_changes',{event:'*',schema:'public',table:'appointments',filter:`caregiver_id=eq.${user}`},()=>void restore()).subscribe():null;
    const timer=setInterval(()=>{if(AppState.currentState==='active')void restore();},6*3600_000);
    return()=>{active=false;clearInterval(timer);resume.remove();if(channel)void supabase.removeChannel(channel);};
  },[user,patient,name,patientNames,Boolean(roster)]);return null; // eslint-disable-line react-hooks/exhaustive-deps
}
