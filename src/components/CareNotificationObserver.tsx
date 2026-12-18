import {useEffect,useRef} from 'react';
import * as Notifications from 'expo-notifications';
import {router,type Href} from 'expo-router';
import {useAuth} from '@/src/providers/AuthProvider';
import {initializeNotifications} from '@/src/lib/notifications';
import {careNotificationRoute} from '@/src/lib/notification-route';
import {stopCareNoticeSound} from '@/src/lib/care-notice-sound';
import {usePatientRoster} from '@/src/providers/PatientProvider';

export function CareNotificationObserver(){
  const {session,isLoading}=useAuth();const userId=session?.user.id;
  const roster=usePatientRoster(),currentRoster=useRef(roster);currentRoster.current=roster;
  useEffect(()=>{void initializeNotifications();},[]);
  useEffect(()=>{
    // Preserve a cold-start tap until session restoration has completed.
    if(isLoading||!userId||roster?.loading)return;
    const open=(notification:Notifications.Notification)=>{
      stopCareNoticeSound();
      if(notification.request.identifier)void Notifications.dismissNotificationAsync(notification.request.identifier).catch(()=>undefined);
      const data=notification.request.content.data,destination=careNotificationRoute(data),patient=data?.elderly_id;
      if(destination&&typeof patient==='string'&&currentRoster.current){void currentRoster.current.selectPatient(patient,destination).catch(()=>undefined);}
      else if(destination)router.push(destination as Href);
    };
    const previous=Notifications.getLastNotificationResponse();
    if(previous?.notification){open(previous.notification);Notifications.clearLastNotificationResponse();}
    const subscription=Notifications.addNotificationResponseReceivedListener(response=>open(response.notification));
    return()=>subscription.remove();
  },[isLoading,userId,roster?.loading]);
  return null;
}
