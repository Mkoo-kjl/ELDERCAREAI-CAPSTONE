import {withPatientScope} from '@/src/components/PatientScreen';
import {WalkthroughScrollView,useWalkthroughAnchor} from '@/src/providers/WalkthroughProvider';
import {careFileUrl} from '@/src/lib/care-files';
import {PrescriptionReview} from '@/src/components/PrescriptionReview';
import {PrescriptionEntryCard} from '@/src/components/PrescriptionEntryCard';
import {MedicationEditor} from '@/src/components/MedicationEditor';
import {PrescriptionImport} from '@/src/components/PrescriptionImport';
import {CareImage} from '@/src/components/CareImage';
import {AppointmentLocationField} from '@/src/components/AppointmentLocationField';
import {appointmentMapUrl,decodeAppointmentLocation} from '@/src/lib/appointment-location';
import {formatCareTime,formatCareDateTime,nextMedicationAt,appointmentPhase,medicationDayDoses,careZoneParts} from '@/src/lib/care-time';
import {groupMedications,medicationSelect,type MedicationRecord} from '@/src/lib/medication';
import type {PrescriptionDraft} from '@/src/lib/prescription';
import {useMinuteClock} from '@/src/hooks/useMinuteClock';
import { Ionicons } from '@expo/vector-icons';
import { router,useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  useColorScheme,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText as Text } from '@/src/components/AppText';
import { CareArtwork } from '@/src/components/CareArtwork';
import { PickerModal } from '@/src/components/PickerModal';
import { medicationDoseStatus, startOfLocalDay, type MedicationDoseStatus, type MedicationDoseTone, type MedicationLogLike } from '@/src/lib/care-status';
import {
  cancelCareNotifications,
  hasNotificationPermission,
  isValidReminderTime,
  scheduleAppointmentNotification,
  scheduleMedicationNotifications,
  secondDailyTime,
} from '@/src/lib/notifications';
import { isCarePushRegistered } from '@/src/lib/watch-push';
import { supabase } from '@/src/lib/supabase';
import { useAuth } from '@/src/providers/AuthProvider';
import { useHealthData } from '@/src/providers/HealthDataProvider';
import { getTheme, palette } from '@/src/theme/colors';
import { fontFamily, typeScale } from '@/src/theme/typography';
import {useCareRefresh} from '@/src/hooks/useCareRefresh';

type Tab = 'Medications' | 'Appointments' | 'Notes' | 'Schedule';
type Medication = MedicationRecord;
type MedicationLog = MedicationLogLike;
type Appointment = { id: string; title: string; doctor_name: string | null; location: string | null; appointment_at: string; notes: string | null; status: string | null; duration_min?:number|null; timezone?:string };
type Note = { id: string; title: string | null; content: string; is_pinned: boolean; updated_at: string };
type Editing = Medication | Appointment | Note | null;

const tabs: Tab[] = ['Medications', 'Appointments', 'Notes', 'Schedule'];
const frequencies = ['Daily', 'Twice daily', 'Weekly', 'As needed'];
const colorTags = [palette.primary, palette.accent, palette.warning, palette.error, palette.purple, palette.pink];

export default withPatientScope(CareScreen);
function CareScreen() {
  const appointmentAnchor=useWalkthroughAnchor('care-appointments');
  const params = useLocalSearchParams<{ tab?: string; metric?:string }>();
  const insets = useSafeAreaInsets();
  const isDark = useColorScheme() === 'dark';
  const theme = getTheme(isDark);
  const { session } = useAuth();
  const { elderly, galaxyWatch } = useHealthData();
  useMinuteClock();
  const [importOpen,setImportOpen]=useState(false);
  const [drafts,setDrafts]=useState<PrescriptionDraft[]>([]);
  const [prescriptionPath,setPrescriptionPath]=useState<string|null>(null);
  const [tab, setTab] = useState<Tab>('Medications');
  const [medications, setMedications] = useState<Medication[]>([]);
  const [medicationLogs, setMedicationLogs] = useState<MedicationLog[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveInFlight=useRef(false);
  const [name, setName] = useState('');
  const [secondary, setSecondary] = useState('');
  const [details, setDetails] = useState('');
  const [location, setLocation] = useState('');
  const [frequency, setFrequency] = useState(frequencies[0]);
  const [reminderTime, setReminderTime] = useState('08:00');
  const [tag, setTag] = useState<string>(colorTags[0]);
  const [date, setDate] = useState(() => new Date(Date.now() + 86_400_000));
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [appointmentTimePickerOpen, setAppointmentTimePickerOpen] = useState(false);
  const [medicationTimePickerOpen, setMedicationTimePickerOpen] = useState(false);
  const medicationTime = new Date();
  const [reminderHour, reminderMinute] = reminderTime.split(':').map(Number);
  medicationTime.setHours(reminderHour, reminderMinute, 0, 0);

  useEffect(() => {
    if (tabs.includes(params.tab as Tab)) setTab(params.tab as Tab);
  }, [params.tab]);

  const load = useCallback(async () => {
    if (!session || !elderly) return;
    setRefreshing(true);
    try {
    const [meds, medLogs, visits, noteRows] = await Promise.all([
      supabase.from('medication_schedules').select(medicationSelect).eq('caregiver_id', session.user.id).eq('elderly_id', elderly.elderly_id).eq('is_active', true).order('created_at', { ascending: false }),
      supabase.from('medication_logs').select('schedule_id, status, scheduled_time, taken_at').eq('elderly_id', elderly.elderly_id).gte('scheduled_time', startOfLocalDay().toISOString()),
      supabase.from('appointments').select('id, title, doctor_name, location, appointment_at, notes, status, duration_min, timezone').eq('caregiver_id', session.user.id).eq('elderly_id', elderly.elderly_id).order('appointment_at'),
      supabase.from('caregiver_notes').select('id, title, content, is_pinned, updated_at').eq('caregiver_id', session.user.id).eq('elderly_id', elderly.elderly_id).order('is_pinned', { ascending: false }).order('updated_at', { ascending: false }),
    ]);
    const error = meds.error ?? medLogs.error ?? visits.error ?? noteRows.error;
    if (error) throw error;
    const medicationRows = (meds.data as Medication[]) ?? [];
    const appointmentRows = (visits.data as Appointment[]) ?? [];
    setMedications(medicationRows);
    setMedicationLogs((medLogs.data as MedicationLog[]) ?? []);
    setAppointments(appointmentRows);
    setNotes((noteRows.data as Note[]) ?? []);
    const remotePushEnabled=await isCarePushRegistered().catch(()=>false);
    if(remotePushEnabled){
      void Promise.all([
        ...medicationRows.map((item)=>cancelCareNotifications('medication',item.id)),
        ...appointmentRows.map((item)=>cancelCareNotifications('appointment',item.id)),
      ]).catch(()=>undefined);
    } else if (await hasNotificationPermission()) {
      void Promise.all([
        ...medicationRows.filter(item=>item.reminder_enabled!==false).map((item) => scheduleMedicationNotifications({ caregiverId:session.user.id,elderlyId:elderly.elderly_id,id: item.id, medicationName: item.medication_name, dosage: item.dosage, frequency: item.frequency, timesOfDay: item.times_of_day ?? [], elderlyName: elderly.full_name, startDate: item.start_date,timezone:item.timezone,endDate:item.end_date,reminderEnabled:item.reminder_enabled }, false)),
        ...appointmentRows.filter((item) => !['completed','cancelled','canceled'].includes(item.status??'')&&new Date(item.appointment_at).getTime() > Date.now()).map((item) => scheduleAppointmentNotification({ caregiverId:session.user.id,elderlyId:elderly.elderly_id,id: item.id, title: item.title, appointmentAt: item.appointment_at, elderlyName: elderly.full_name, doctorName: item.doctor_name, location: item.location, purpose:item.notes }, false)),
      ]).catch(() => undefined);
    }
    } catch(error) {
      Alert.alert('Unable to refresh care data',error instanceof Error?error.message:'Pull to refresh and try again.');
    } finally { setRefreshing(false); }
  }, [elderly, session]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useCareRefresh(elderly?.elderly_id,load);

  const openForm = (item: Editing = null) => {
    const formTab = tab === 'Schedule' ? 'Appointments' : tab;
    if(tab==='Schedule'){setTab('Appointments');}
    if(!item){setDrafts([]);setPrescriptionPath(null);}
    setEditing(item);
    setDatePickerOpen(false);
    setAppointmentTimePickerOpen(false);
    setMedicationTimePickerOpen(false);
    if (formTab === 'Medications') {
      const med = item as Medication | null;
      setName(med?.medication_name ?? ''); setSecondary(med?.dosage ?? ''); setDetails(med?.instructions ?? ''); setFrequency(med?.frequency ?? frequencies[0]); setTag(med?.color_tag ?? colorTags[0]); setReminderTime(med?.times_of_day?.[0] ?? '08:00');
    } else if (formTab === 'Appointments') {
      const appointment = item as Appointment | null;
      setName(appointment?.title ?? ''); setSecondary(appointment?.doctor_name ?? ''); setLocation(appointment?.location ?? ''); setDetails(appointment?.notes ?? ''); setDate(appointment ? new Date(appointment.appointment_at) : new Date(Date.now() + 86_400_000));
    } else {
      const note = item as Note | null;
      setName(note?.title ?? ''); setDetails(note?.content ?? ''); setSecondary(''); setLocation('');
    }
    setModalOpen(true);
  };

  const save = async () => {
    if(saveInFlight.current)return;
    if (!session || !elderly || (tab !== 'Notes' && !name.trim()) || (tab === 'Notes' && !details.trim())) { Alert.alert('Missing information', tab === 'Notes' ? 'Add note content.' : 'Add a name or title.'); return; }
    if (tab === 'Appointments' && (!Number.isFinite(date.getTime()) || date.getTime() < Date.now())) { Alert.alert('Choose a future time', 'Choose a valid appointment date and time in the future.'); return; }
    if (tab === 'Medications' && frequency !== 'As needed' && !isValidReminderTime(reminderTime)) { Alert.alert('Invalid reminder time', 'Use 24-hour HH:MM format, for example 08:00 or 20:30.'); return; }
    saveInFlight.current=true;setSaving(true);
    try {
      let reminderWarning: string | null = null;
      if (tab === 'Medications') {
        const timesOfDay = frequency === 'As needed' ? [] : frequency === 'Twice daily' ? [reminderTime, secondDailyTime(reminderTime)] : [reminderTime];
        const payload = { elderly_id: elderly.elderly_id, caregiver_id: session.user.id, medication_name: name.trim(), dosage: secondary.trim() || null, frequency, times_of_day: timesOfDay, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Manila', reminder_enabled: frequency !== 'As needed', instructions: details.trim() || null, color_tag: tag, updated_at: new Date().toISOString() };
        const result = editing ? await supabase.from('medication_schedules').update(payload).eq('id', editing.id).select('id, start_date').single() : await supabase.from('medication_schedules').insert(payload).select('id, start_date').single();
        if (result.error) throw result.error;
        try {
          if(await isCarePushRegistered())await cancelCareNotifications('medication',result.data.id);
          else {
          const scheduled = await scheduleMedicationNotifications({ caregiverId:session.user.id,elderlyId:elderly.elderly_id,id: result.data.id, medicationName: name.trim(), dosage: secondary.trim() || null, frequency, timesOfDay, elderlyName: elderly.full_name, startDate: result.data.start_date });
          if (!scheduled) reminderWarning = 'Medication saved, but notification permission was not granted.';
          }
        } catch { reminderWarning = 'Medication saved. Reminder setup could not finish. Open Alerts to enable background notifications, or check the phone notification permission.'; }
      } else if (tab === 'Appointments') {
        const payload = { elderly_id: elderly.elderly_id, caregiver_id: session.user.id, title: name.trim(), doctor_name: secondary.trim() || null, location: location.trim() || null, notes: details.trim() || null, appointment_at: date.toISOString(), timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Asia/Manila',status:'upcoming',reminder_sent:false, updated_at: new Date().toISOString() };
        const result = editing ? await supabase.from('appointments').update(payload).eq('id', editing.id).select('id').single() : await supabase.from('appointments').insert(payload).select('id').single();
        if (result.error) throw result.error;
        try {
          if(await isCarePushRegistered())await cancelCareNotifications('appointment',result.data.id);
          else {
          const scheduled = await scheduleAppointmentNotification({ caregiverId:session.user.id,elderlyId:elderly.elderly_id,id: result.data.id, title: name.trim(), appointmentAt: date.toISOString(), elderlyName: elderly.full_name, doctorName: secondary.trim() || null, location: location.trim() || null, purpose:details.trim() || null });
          if (!scheduled) reminderWarning = 'Appointment saved, but notification permission was not granted.';
          }
        } catch { reminderWarning = 'Appointment saved. Reminder setup could not finish. Open Alerts to enable background notifications, or check the phone notification permission.'; }
      } else {
        const payload = { elderly_id: elderly.elderly_id, caregiver_id: session.user.id, title: name.trim() || null, content: details.trim(), updated_at: new Date().toISOString() };
        const result = editing ? await supabase.from('caregiver_notes').update(payload).eq('id', editing.id) : await supabase.from('caregiver_notes').insert(payload);
        if (result.error) throw result.error;
      }
      setModalOpen(false); await load();
      if (reminderWarning) Alert.alert('Saved — reminder setup needs attention', reminderWarning);
    } catch (caught) { Alert.alert('Unable to save', caught instanceof Error ? caught.message : 'Please try again.'); }
    finally { saveInFlight.current=false;setSaving(false); }
  };

  const markTaken = async (item: Medication) => {
    if (!session || !elderly) return;
    if(item.frequency.toLowerCase()==='as needed'){
      const {error}=await supabase.from('medication_logs').insert({schedule_id:item.id,elderly_id:elderly.elderly_id,scheduled_time:new Date().toISOString(),taken_at:new Date().toISOString(),status:'taken',recorded_by:session.user.id});
      if(error)Alert.alert('Unable to record dose',error.message);else await load();return;
    }
    const doses=medicationDayDoses(item,careZoneParts(new Date(),item.timezone).day)
      .filter(date=>date.getTime()<=Date.now()+300_000&&!medicationLogs.some(log=>log.schedule_id===item.id&&log.status==='taken'&&log.scheduled_time&&Math.floor(Date.parse(log.scheduled_time)/60000)===Math.floor(date.getTime()/60000)));
    if(!doses.length){Alert.alert('No dose to confirm','The scheduled doses are already recorded, or the next dose is not due yet.');return;}
    Alert.alert('Confirm the dose taken',`${item.medication_name}${item.dosage?` · ${item.dosage}`:''}. Select the scheduled dose you actually took.`,[
      {text:'Cancel',style:'cancel'},...doses.slice(-2).map(date=>({text:formatCareTime(`${date.getHours()}:${String(date.getMinutes()).padStart(2,'0')}`),onPress:()=>void(async()=>{
        const {error}=await supabase.rpc('mark_medication_taken',{p_schedule:item.id,p_scheduled:date.toISOString(),p_zone:Intl.DateTimeFormat().resolvedOptions().timeZone});
        if(error)Alert.alert('Dose not recorded','Refresh the schedule and try again. The dose must match its scheduled day and time.');else await load();
      })()})),
    ]);
  };

  const remove = (kind: Tab, item: Editing) => Alert.alert(`Delete ${kind === 'Medications' ? 'medication' : kind === 'Appointments' ? 'appointment' : 'note'}?`, 'This action cannot be undone.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => {
    if (!item) return;
    const result = kind === 'Medications' ? await supabase.from('medication_schedules').update({ is_active: false }).eq('id', item.id) : kind === 'Appointments' ? await supabase.from('appointments').delete().eq('id', item.id) : await supabase.from('caregiver_notes').delete().eq('id', item.id);
    if (result.error) Alert.alert('Unable to delete', result.error.message); else {
      if (kind === 'Medications') await cancelCareNotifications('medication', item.id);
      if (kind === 'Appointments') await cancelCareNotifications('appointment', item.id);
      await load();
    }
  } }]);

  const togglePin = async (item: Note) => { const { error } = await supabase.from('caregiver_notes').update({ is_pinned: !item.is_pinned, updated_at: new Date().toISOString() }).eq('id', item.id); if (error) Alert.alert('Unable to update note', error.message); else await load(); };

  const finishAppointment=async(item:Appointment)=>{
    Alert.alert('Complete appointment?',`Mark ${item.title} as completed?`,[{text:'Cancel',style:'cancel'},{text:'Complete',onPress:()=>void(async()=>{const {error}=await supabase.from('appointments').update({status:'completed',updated_at:new Date().toISOString()}).eq('id',item.id).eq('caregiver_id',session!.user.id);if(error)Alert.alert('Unable to update',error.message);else{await cancelCareNotifications('appointment',item.id);await load();}})()}]);
  };
  const visibleMeds=[...medications].filter(item=>!params.metric||item.related_vitals?.includes(params.metric as never)).sort((a,b)=>(nextMedicationAt(a)?.getTime()??Infinity)-(nextMedicationAt(b)?.getTime()??Infinity)||a.medication_name.localeCompare(b.medication_name));
  const medicationGroups=groupMedications(visibleMeds);
  const orderedAppointments=[...appointments].sort((a,b)=>Number(['Completed','Cancelled'].includes(appointmentPhase(a)))-Number(['Completed','Cancelled'].includes(appointmentPhase(b)))||Date.parse(a.appointment_at)-Date.parse(b.appointment_at));
  const timeline=[...medications.flatMap(item=>{
    const day=careZoneParts(new Date(),item.timezone).day;
    return Array.from({length:7},(_,offset)=>{const date=new Date(`${day}T12:00:00Z`);date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10);}).flatMap(day=>medicationDayDoses(item,day)).map(at=>{
      const taken=medicationLogs.some(log=>log.schedule_id===item.id&&log.status==='taken'&&log.scheduled_time&&Math.floor(Date.parse(log.scheduled_time)/60000)===Math.floor(at.getTime()/60000));
      const phase=taken?'Completed':at.getTime()<Date.now()-300000?'Past · review':at.getTime()<=Date.now()?'Due now':'Upcoming';
      return {id:`${item.id}:${at.getTime()}`,at:at.toISOString(),title:item.medication_name,kind:'Medication',phase,detail:[item.dosage,item.frequency].filter(Boolean).join(' · ')};
    });
  }),...appointments.map(item=>({id:item.id,at:item.appointment_at,title:item.title,kind:'Appointment',phase:appointmentPhase(item),detail:[item.doctor_name,decodeAppointmentLocation(item.location).label].filter(Boolean).join(' · ')}))].sort((a,b)=>{
    const rank=(phase:string)=>phase==='Ongoing'||phase==='Due now'?0:phase==='Upcoming'?1:phase==='Past · review'?2:3;
    return rank(a.phase)-rank(b.phase)||Date.parse(a.at)-Date.parse(b.at)||a.id.localeCompare(b.id);
  });

  return <View style={[styles.screen, { backgroundColor: theme.background, paddingTop: insets.top }]}>
    <View style={styles.header}><Text style={[styles.title, { color: theme.text }]}>Care plan</Text><Text style={[styles.subtitle, { color: theme.subtitle }]}>Medication, appointments and notes</Text>{elderly?<Text style={[styles.subtitle,{color:palette.primaryDark}]}>Patient: {elderly.full_name}</Text>:null}</View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.tabScroller,{backgroundColor:theme.cardElevated}]} contentContainerStyle={styles.tabs}>{tabs.map((item) => <Pressable key={item} accessibilityRole="tab" accessibilityState={{selected:tab===item}} onPress={() => setTab(item)} style={[styles.tab, tab === item && styles.activeTab]}><Text numberOfLines={1} style={[styles.tabText, { color: tab === item ? palette.text : theme.subtitle }]}>{item}</Text></Pressable>)}</ScrollView>
    <WalkthroughScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} colors={[palette.primary]} />} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 110 }]}>
      {tab==='Medications'?<><PrescriptionEntryCard onPress={()=>setImportOpen(true)}/>{params.metric?<Text style={{color:theme.subtitle,marginBottom:12}}>Prescriptions linked by the caregiver to this vital. Follow the existing instructions; do not take an extra dose because of an alert.</Text>:null}{params.metric?<Pressable onPress={()=>router.replace('/care?tab=Medications')} style={{minHeight:44,justifyContent:'center',marginBottom:10}}><Text style={{color:palette.primaryDark}}>View all medications</Text></Pressable>:null}</>:null}
      {tab==='Schedule'?<><Text style={{color:theme.subtitle,marginBottom:15}}>Chronological schedule · 7 days of medication doses and appointment history</Text>{timeline.map(event=><View key={`${event.kind}:${event.id}`} style={{padding:16,marginBottom:10,borderLeftWidth:4,borderLeftColor:event.phase==='Ongoing'?palette.warning:event.phase==='Completed'?palette.accentDark:palette.primaryDark,backgroundColor:theme.cardElevated,borderRadius:12}}><Text style={{color:theme.subtitle}}>{formatCareDateTime(event.at)} · {event.kind}</Text><Text style={{color:theme.text,fontSize:17,marginVertical:6}}>{event.title}</Text><Text style={{color:theme.subtitle}}>{event.detail}</Text><Text style={{color:palette.primaryDark,marginTop:8}}>{event.phase}</Text></View>)}{!timeline.length&&!refreshing?<Text style={{color:theme.subtitle}}>No scheduled activities yet. Add an appointment or medication.</Text>:null}</>:null}
      {tab === 'Medications' ? medicationGroups.map(group=><View key={group.key} style={group.isPrescription?{borderWidth:1,borderColor:palette.primaryDark,borderRadius:16,padding:10,marginBottom:14}:undefined}>
        {group.isPrescription?<View style={{padding:8,gap:6,marginBottom:8}}><Text style={{color:palette.primaryDark,fontSize:18}}>Prescription · {group.medications.length} {group.medications.length===1?'medication':'medications'}</Text>{group.medications[0].prescription_date?<Text style={{color:theme.subtitle}}>Issued: {group.medications[0].prescription_date}</Text>:null}{group.medications[0].prescription_path?<Pressable accessibilityRole="button" onPress={()=>{if(session)void careFileUrl(group.medications[0].prescription_path!,session.user.id).then(url=>Linking.openURL(url)).catch(()=>Alert.alert('Prescription unavailable','Check your connection and retry.'));}} style={{minHeight:44,justifyContent:'center'}}><Text style={{color:palette.primaryDark}}>View original prescription</Text></Pressable>:null}</View>:null}
        {group.medications.map((item) => {
        const status = medicationDoseStatus(item, medicationLogs);
        return <View key={item.id} style={[styles.card, { backgroundColor: isDark ? theme.cardElevated : status.tone === 'taken' ? palette.mintSurface : status.tone === 'due' || status.tone === 'soon' ? palette.lemonSurface : theme.cardElevated }]}><View style={[styles.colorBar, { backgroundColor: item.color_tag ?? medicationToneColor(status.tone) }]} /><View style={styles.leadingArtwork}><CareImage path={item.image_path} size={52}/></View><View style={styles.cardBody}><View style={styles.medTop}><View style={styles.medTitleWrap}><Text style={[styles.cardTitle, { color: theme.text }]}>{item.medication_name}</Text><Text style={[styles.meta, { color: theme.subtitle }]}>{[item.dosage, item.frequency].filter(Boolean).join(' • ')}</Text></View><MedicationStatusPill status={status} /></View>{item.reminder_enabled && item.times_of_day?.length ? <View style={styles.reminderRow}><Ionicons name="notifications-outline" size={14} color={palette.primaryDark} /><Text style={styles.reminderText}>{item.times_of_day.map(formatCareTime).join(' and ')}</Text></View> : null}{item.start_date||item.end_date?<Text style={[styles.meta,{color:theme.subtitle}]}>{item.start_date??'Start not specified'}{item.end_date?` → ${item.end_date}`:''} · {item.timezone??'Local time'}</Text>:null}{item.instructions ? <Text style={[styles.body, { color: theme.subtitle }]}>{item.instructions}</Text> : null}<View style={styles.actions}><Action icon="checkmark" label="Taken" color={palette.accentDark} onPress={() => void markTaken(item)} /><Action icon="create-outline" label="Edit" color={palette.primaryDark} onPress={() => openForm(item)} /><Action icon="trash-outline" label="Delete" color={palette.error} onPress={() => remove(tab, item)} /></View></View></View>;
      })}</View>) : null}
      {tab === 'Appointments' ? orderedAppointments.map((item) => {
        const destination=decodeAppointmentLocation(item.location);
        return <View key={item.id} style={[styles.card, { backgroundColor: theme.cardElevated }]}><View style={styles.leadingArtwork}><CareArtwork kind="appointment" size={52} /></View><View style={styles.cardBody}><Text style={[styles.cardTitle, { color: theme.text }]}>{item.title}</Text><Text style={[styles.meta, { color: theme.subtitle }]}>{formatCareDateTime(item.appointment_at)} · {appointmentPhase(item)}</Text>{item.doctor_name || item.location ? <Text style={[styles.body, { color: theme.subtitle }]}>{[item.doctor_name, destination.label].filter(Boolean).join(' • ')}</Text> : null}{destination.point?<Action icon="map-outline" label="Open map" color={palette.primaryDark} onPress={()=>void Linking.openURL(appointmentMapUrl(destination.point!)).catch(()=>Alert.alert('Map unavailable','Please try again.'))}/>:null}{item.notes?<Text style={[styles.body,{color:theme.subtitle}]}>{item.notes}</Text>:null}<View style={styles.actions}>{!['Completed','Cancelled'].includes(appointmentPhase(item))?<Action icon="checkmark" label="Complete" color={palette.accentDark} onPress={()=>void finishAppointment(item)}/>:null}<Action icon="create-outline" label="Edit" color={palette.primaryDark} onPress={() => openForm(item)} /><Action icon="trash-outline" label="Delete" color={palette.error} onPress={() => remove(tab, item)} /></View></View></View>;
      }) : null}
      {tab === 'Notes' ? notes.map((item) => <Pressable key={item.id} onPress={() => openForm(item)} style={[styles.noteCard, { backgroundColor: theme.cardElevated }]}><View style={styles.noteTop}><CareArtwork kind="note" size={43} /><Text numberOfLines={2} style={[styles.cardTitle, styles.noteTitle, { color: theme.text }]}>{item.title || 'Untitled note'}</Text><Pressable hitSlop={10} onPress={() => void togglePin(item)}><Ionicons name={item.is_pinned ? 'pin' : 'pin-outline'} size={19} color={item.is_pinned ? palette.warning : theme.subtitle} /></Pressable></View><Text numberOfLines={4} style={[styles.body, { color: theme.subtitle }]}>{item.content}</Text><View style={styles.actions}><Action icon="create-outline" label="Edit" color={palette.primaryDark} onPress={() => openForm(item)} /><Action icon="trash-outline" label="Delete" color={palette.error} onPress={() => remove(tab, item)} /></View></Pressable>) : null}
      {tab!=='Schedule'&&(tab === 'Medications' ? visibleMeds : tab === 'Appointments' ? appointments : notes).length === 0 && !refreshing ? <View style={styles.empty}><Ionicons name={tab === 'Medications' ? 'medkit-outline' : tab === 'Appointments' ? 'calendar-outline' : 'document-text-outline'} size={42} color={theme.subtitle} /><Text style={[styles.emptyTitle, { color: theme.text }]}>No {tab.toLowerCase()} yet</Text><Text style={[styles.emptyBody, { color: theme.subtitle }]}>Tap + to create the first one.</Text></View> : null}
    </WalkthroughScrollView>
    <Pressable ref={appointmentAnchor} collapsable={false} accessibilityLabel={`Add ${tab==='Schedule'?'Appointment':tab.slice(0, -1)}`} onPress={() => openForm()} style={[styles.fabWrap, { bottom: insets.bottom + 77 }]}><View style={styles.fab}><Ionicons name="add" size={26} color="#FFFFFF" /></View></Pressable>
    <MedicationEditor key={`${session?.user.id}:${elderly?.elderly_id}`} visible={modalOpen&&tab==='Medications'&&!drafts.length} item={editing as Medication|null} onClose={()=>setModalOpen(false)} onSaved={()=>{void load();setModalOpen(false);}}/><PrescriptionReview key={`rx:${session?.user.id}:${elderly?.elderly_id}`} visible={modalOpen&&drafts.length>0} drafts={drafts} path={prescriptionPath} onClose={()=>{setModalOpen(false);setDrafts([]);setPrescriptionPath(null);}} onSaved={()=>{void load();setModalOpen(false);setDrafts([]);setPrescriptionPath(null);}}/><PrescriptionImport visible={importOpen} onClose={()=>setImportOpen(false)} onDrafts={(values,path)=>{setImportOpen(false);setTab('Medications');setEditing(null);setDrafts(values);setPrescriptionPath(path);setModalOpen(true);}}/><Modal visible={modalOpen&&tab!=='Medications'} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}><KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><View style={[styles.sheet, { backgroundColor: theme.cardElevated, paddingBottom: Math.max(insets.bottom, 18) }]}><View style={styles.formHeader}><Text style={[styles.formTitle, { color: theme.text }]}>{editing ? 'Edit' : 'Add'} {tab.slice(0, -1)}</Text><Pressable onPress={() => setModalOpen(false)}><Ionicons name="close" size={24} color={theme.text} /></Pressable></View><ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} contentContainerStyle={styles.sheetContent}>
      <Field label={tab === 'Medications' ? 'Medication name' : 'Title'} value={name} onChangeText={setName} />
      {tab !== 'Notes' ? <Field label={tab === 'Medications' ? 'Dosage' : 'Doctor name'} value={secondary} onChangeText={setSecondary} /> : null}
      {tab === 'Medications' ? <><Text style={[styles.fieldLabel, { color: theme.subtitle }]}>FREQUENCY</Text><View style={styles.choices}>{frequencies.map((item) => <Pressable key={item} onPress={() => setFrequency(item)} style={[styles.choice, { backgroundColor: theme.card, borderColor: theme.border }, frequency === item && styles.choiceActive]}><Text style={[styles.choiceText, { color: frequency === item ? palette.text : theme.text }]}>{item}</Text></Pressable>)}</View>{frequency !== 'As needed' ? <><Text style={[styles.fieldLabel, { color: theme.subtitle }]}>REMINDER TIME</Text><Pressable accessibilityRole="button" accessibilityLabel="Choose medication reminder time" onPress={() => setMedicationTimePickerOpen(true)} style={[styles.dateButton, { backgroundColor: theme.card, borderColor: theme.border }]}><Ionicons name="time-outline" size={18} color={palette.primaryDark} /><Text style={[styles.dateButtonText, { color: theme.text }]}>{medicationTime.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</Text><Ionicons name="chevron-down" size={16} color={theme.subtitle} /></Pressable>{frequency === 'Twice daily' && isValidReminderTime(reminderTime) ? <Text style={[styles.timeHint, { color: theme.subtitle }]}>Reminders at {reminderTime} and {secondDailyTime(reminderTime)}</Text> : null}</> : <Text style={[styles.timeHint, { color: theme.subtitle }]}>As-needed medications do not receive scheduled reminders.</Text>}<Text style={[styles.fieldLabel, { color: theme.subtitle }]}>COLOR TAG</Text><View style={styles.colorChoices}>{colorTags.map((color) => <Pressable key={color} onPress={() => setTag(color)} style={[styles.colorChoice, { backgroundColor: color }, tag === color && styles.colorActive]} />)}</View></> : null}
      {tab === 'Appointments' ? <><Text style={[styles.fieldLabel, { color: theme.subtitle }]}>APPOINTMENT DATE & TIME</Text><View style={styles.dateTimeRow}><Pressable accessibilityRole="button" accessibilityLabel="Choose appointment date" onPress={() => setDatePickerOpen(true)} style={[styles.dateButton, styles.dateTimeButton, { backgroundColor: theme.card, borderColor: theme.border }]}><CareArtwork kind="appointment" size={27} /><Text numberOfLines={1} style={[styles.dateButtonText, { color: theme.text }]}>{date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Choose appointment time" onPress={() => setAppointmentTimePickerOpen(true)} style={[styles.dateButton, styles.dateTimeButton, { backgroundColor: theme.card, borderColor: theme.border }]}><Ionicons name="time-outline" size={18} color={palette.primaryDark} /><Text numberOfLines={1} style={[styles.dateButtonText, { color: theme.text }]}>{formatCareTime(`${date.getHours()}:${String(date.getMinutes()).padStart(2,'0')}`)}</Text></Pressable></View></> : null}
      {tab === 'Appointments' ? <AppointmentLocationField value={location} onChange={setLocation} initialCenter={galaxyWatch?.latitude!=null&&galaxyWatch?.longitude!=null?{latitude:galaxyWatch.latitude,longitude:galaxyWatch.longitude}:null}/> : null}
      <Field label={tab === 'Appointments' ? 'Notes' : tab === 'Medications' ? 'Instructions' : 'Note content'} value={details} onChangeText={setDetails} multiline />
      <Pressable onPress={() => void save()} disabled={saving} style={styles.save}><Text style={styles.saveText}>{saving ? 'Saving…' : 'Save'}</Text></Pressable>
    </ScrollView></View></KeyboardAvoidingView></Modal>
    <PickerModal visible={datePickerOpen} mode="date" title="Appointment date" minDate={new Date()} value={date} onChange={setDate} onClose={() => setDatePickerOpen(false)} />
    <PickerModal visible={appointmentTimePickerOpen} mode="time" title="Appointment time" value={date} onChange={setDate} onClose={() => setAppointmentTimePickerOpen(false)} />
    <PickerModal visible={medicationTimePickerOpen} mode="time" title="Medication reminder" value={medicationTime} onChange={(next) => setReminderTime(`${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`)} onClose={() => setMedicationTimePickerOpen(false)} />
  </View>;
}

function MedicationStatusPill({ status }: { status: MedicationDoseStatus }) {
  const color = medicationToneColor(status.tone);
  return <View style={[styles.statusPill, { backgroundColor: `${color}14` }]}><Ionicons name={medicationToneIcon(status.tone)} size={13} color={color} /><Text style={[styles.statusText, { color }]}>{status.label}</Text></View>;
}
function medicationToneColor(tone: MedicationDoseTone) {
  if (tone === 'taken') return palette.accentDark;
  if (tone === 'missed') return palette.error;
  if (tone === 'due' || tone === 'soon') return palette.warning;
  if (tone === 'as_needed') return palette.purple;
  return palette.primaryDark;
}
function medicationToneIcon(tone: MedicationDoseTone): keyof typeof Ionicons.glyphMap {
  if (tone === 'taken') return 'checkmark-circle';
  if (tone === 'missed') return 'alert-circle';
  if (tone === 'due' || tone === 'soon') return 'time';
  if (tone === 'as_needed') return 'hand-left-outline';
  return 'notifications-outline';
}
function Field({ label, multiline, ...props }: { label: string; multiline?: boolean; value: string; onChangeText: (value: string) => void }) { const theme = getTheme(useColorScheme() === 'dark'); return <View style={styles.field}><Text style={[styles.fieldLabel, { color: theme.subtitle }]}>{label.toUpperCase()}</Text><TextInput {...props} accessibilityLabel={label} multiline={multiline} placeholderTextColor={theme.subtitle} style={[styles.input, multiline && styles.multiline, { color: theme.text, backgroundColor: theme.card, borderColor: theme.border }]} /></View>; }
function Action({ icon, label, color, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; color: string; onPress: () => void }) { return <Pressable onPress={onPress} style={styles.action}><Ionicons name={icon} size={15} color={color} /><Text style={[styles.actionText, { color }]}>{label}</Text></Pressable>; }

const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 14 }, title: { ...typeScale.screenTitle }, subtitle: { marginTop: 3, ...typeScale.subhead }, tabScroller:{marginHorizontal:18,borderRadius:14,flexGrow:0}, tabs: { padding: 4, gap:4, flexDirection: 'row',alignItems:'center' }, tab: { flexShrink:0,minHeight:46,paddingHorizontal:16,paddingVertical:10,borderRadius:10,alignItems:'center',justifyContent:'center' }, activeTab: { backgroundColor: palette.aquaSurface }, tabText: { fontSize: 13, fontFamily: fontFamily.semiBold,flexShrink:0 }, content: { padding: 18, gap: 8 },
  card: { borderRadius: 14, overflow: 'hidden', flexDirection: 'row', minHeight: 112 }, colorBar: { width: 4 }, leadingArtwork: { width: 62, paddingLeft: 8, paddingTop: 12, alignItems: 'center' }, cardBody: { flex: 1, padding: 13 }, medTop: { flexDirection: 'row',flexWrap:'wrap', alignItems: 'flex-start', gap: 9 }, medTitleWrap: { flexGrow:1,flexBasis:130,minWidth:0 }, cardTitle: { ...typeScale.cardTitle }, meta: { marginTop: 3, ...typeScale.caption }, statusPill: { minHeight: 25, borderRadius: 11, paddingHorizontal: 7, flexDirection: 'row', alignItems: 'center', gap: 4 }, statusText: { fontSize: 10, fontFamily: fontFamily.semiBold }, reminderRow: { marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 5 }, reminderText: { color: palette.primaryDark, fontSize: 11, fontFamily: fontFamily.semiBold }, body: { marginTop: 7, ...typeScale.subhead }, actions: { flexDirection: 'row',flexWrap:'wrap', gap: 14, marginTop: 12 }, action: { flexDirection: 'row', alignItems: 'center', gap: 4 }, actionText: { fontSize: 11, fontFamily: fontFamily.semiBold }, noteCard: { borderRadius: 14, padding: 14 }, noteTop: { flexDirection: 'row', alignItems: 'center', gap: 9 }, noteTitle: { flex: 1 }, empty: { alignItems: 'center', paddingTop: 70 }, emptyTitle: { marginTop: 12, ...typeScale.sectionTitle }, emptyBody: { marginTop: 4, ...typeScale.subhead }, fabWrap: { position: 'absolute', right: 20 }, fab: { width: 52, height: 52, borderRadius: 26, backgroundColor: palette.text, alignItems: 'center', justifyContent: 'center' },
  overlay: { flex: 1, backgroundColor: '#00000066', justifyContent: 'flex-end' }, sheet: { maxHeight: '88%', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 18 }, sheetContent: { paddingBottom: 18 }, formHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }, formTitle: { ...typeScale.sectionTitle }, field: { marginTop: 12 }, fieldLabel: { ...typeScale.eyebrow, marginBottom: 7, marginTop: 12 }, input: { minHeight: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 11, ...typeScale.body }, multiline: { minHeight: 92, textAlignVertical: 'top' }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 }, choice: { borderWidth: 1, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 12 }, choiceActive: { backgroundColor: palette.aquaSurface, borderColor: palette.primaryDark }, choiceText: { fontSize: 11, fontFamily: fontFamily.semiBold }, timeHint: { marginTop: 7, ...typeScale.caption }, colorChoices: { flexDirection: 'row', gap: 13 }, colorChoice: { width: 31, height: 31, borderRadius: 16 }, colorActive: { borderWidth: 4, borderColor: '#FFFFFF' }, dateTimeRow: { flexDirection: 'row', gap: 8 }, dateButton: { minHeight: 50, borderWidth: 1, borderRadius: 14, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 9 }, dateTimeButton: { flex: 1, minWidth: 0, paddingHorizontal: 8 }, dateButtonText: { flexShrink: 1, fontFamily: fontFamily.semiBold, fontSize: 12 }, save: { marginTop: 22, height: 51, borderRadius: 14, backgroundColor: palette.primaryDark, alignItems: 'center', justifyContent: 'center' }, saveText: { color: '#FFFFFF', ...typeScale.button },
});
