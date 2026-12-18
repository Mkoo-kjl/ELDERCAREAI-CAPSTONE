import {WalkthroughScrollView,useWalkthroughAnchor} from '@/src/providers/WalkthroughProvider';
import { Ionicons } from '@expo/vector-icons';
import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef,useState } from 'react';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, useColorScheme, View } from 'react-native';

import { AppText as Text } from '@/src/components/AppText';
import { LiveLocationMap } from '@/src/components/LiveLocationMap';
import { useWatchTrack } from '@/src/hooks/useWatchTrack';
import {useSafeZone} from '@/src/hooks/useSafeZone';
import {SafeZonePanel} from '@/src/components/SafeZonePanel';
import {FeatureMessage} from '@/src/components/CareFeature';
import type {ZoneOverlay} from '@/src/lib/safe-zone';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { relativeTime } from '@/src/lib/format';
import { watchMapPosition,watchReadingFresh,trackingSourceLabel } from '@/src/lib/galaxy-watch';
import {newestWatchPosition} from '@/src/lib/location-map';
import {usePatientRoster} from '@/src/providers/PatientProvider';
import {PatientSelector} from '@/src/components/PatientSelector';
import type {PatientMapPoint} from '@/src/lib/location-map';
import { useAuth } from '@/src/providers/AuthProvider';
import { useHealthData } from '@/src/providers/HealthDataProvider';
import { getTheme, palette } from '@/src/theme/colors';
import { fontFamily, typeScale } from '@/src/theme/typography';

export default function LocationScreen(){
  const roster=usePatientRoster();
  const [showLabels,setShowLabels]=useState(true);
  return <LastSyncLocationScreen key={roster?.selectedId??'no-patient'} showLabels={showLabels} onLabelsChange={setShowLabels}/>;
}

function LastSyncLocationScreen({showLabels,onLabelsChange}:{showLabels:boolean;onLabelsChange:(visible:boolean)=>void}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const theme = getTheme(useColorScheme() === 'dark');
  const { session } = useAuth();
  const { elderly, galaxyWatch, error: watchError, refresh } = useHealthData();
  const roster=usePatientRoster();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const error = watchError;
  const track = useWatchTrack(elderly?.elderly_id, galaxyWatch?.device_id);
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1_000);return()=>clearInterval(timer);},[]);
  const watchFix=newestWatchPosition(watchMapPosition(galaxyWatch),track.points,now);
  const location=watchFix?{...watchFix,id:galaxyWatch?.device_id??'last-known',recorded_at:watchFix.measured_at}:null;
  const gpsLive=Boolean(galaxyWatch?.monitoring&&watchFix&&watchReadingFresh(watchFix.measured_at,now,15_000));
  const watchConnected=watchReadingFresh(galaxyWatch?.received_at,now,30_000);
  const ageLabel=(stamp:string|null|undefined)=>stamp&&Number.isFinite(Date.parse(stamp))?`${Math.max(0,Math.round((now-Date.parse(stamp))/1000))}s ago`:'not received';
  const zone=useSafeZone(session?.user.id,elderly?.elderly_id);
  const [preview,setPreview]=useState<ZoneOverlay|null>(null),[selecting,setSelecting]=useState(false),[picked,setPicked]=useState<{latitude:number;longitude:number}|null>(null);
  const scroll=useRef<ScrollView>(null);
  const zoneAnchor=useWalkthroughAnchor('location-zone');
  const overlay=preview??zone.zone;
  const patientPoints:PatientMapPoint[]=(roster?.watches??[]).flatMap(device=>{
    const state=roster?.states.find(row=>row.elderly_id===device.elderly_id&&row.device_id===device.id),position=watchMapPosition(state);
    const person=roster?.patients.find(row=>row.elderly_id===device.elderly_id);
    return position&&person?[{id:person.elderly_id,name:person.full_name,photoUrl:person.photo_url,position,live:Boolean(state?.monitoring&&watchReadingFresh(position.measured_at,now,15000)&&watchReadingFresh(state.received_at,now,30000))}]:[];
  });
  const primary=watchFix&&elderly?{id:elderly.elderly_id,name:elderly.full_name,photoUrl:elderly.photo_url,position:watchFix,live:gpsLive}:patientPoints[0];
  const mapPosition=primary?.position??null;
  const updatePreview=useCallback((value:ZoneOverlay|null)=>{setPreview(value);if(!value)setSelecting(false);},[]);

  const load = useCallback(async (pull = false) => {
    if (!session) return;
    setRefreshing(pull);
    try { await refresh(false, true); } finally { setLoading(false); setRefreshing(false); }
  }, [refresh, session]);

  useEffect(() => { void load(); }, [load]);
  if (!session) return <Redirect href="/login" />;

  const coordinates = location ? { latitude: location.latitude, longitude: location.longitude } : null;
  const openExternalMap = () => {
    if (!coordinates) return;
    void Linking.openURL(`https://www.openstreetmap.org/?mlat=${coordinates.latitude}&mlon=${coordinates.longitude}#map=16/${coordinates.latitude}/${coordinates.longitude}`);
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Pressable accessibilityLabel="Go back" onPress={() => router.back()} style={[styles.back, { backgroundColor: theme.card }]}><Ionicons name="arrow-back" size={22} color={theme.text} /></Pressable>
        <View style={styles.headerCopy}><Text style={[styles.title, { color: theme.text }]}>Live location tracking</Text><Text style={[styles.subtitle, { color: theme.subtitle }]}>{gpsLive ? 'Receiving location updates' : watchConnected?'Watch connected · waiting for location':'Waiting or showing the last known position'}</Text></View>
      </View>

      <WalkthroughScrollView ref={scroll} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => {void load(true);void zone.refresh();}} colors={[palette.primary]} />} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        {roster?<><PatientSelector patient={elderly} destination={null}/><Text style={[typeScale.sectionTitle,{color:theme.text,marginBottom:10}]}>{roster.watches.length} paired watch{roster.watches.length===1?'':'es'}</Text>
          {roster.watches.map(device=>{const person=roster.patients.find(row=>row.elderly_id===device.elderly_id),point=patientPoints.find(row=>row.id===device.elderly_id);return <Pressable key={device.id} accessibilityRole="button" onPress={()=>void roster.selectPatient(device.elderly_id,null)} style={{padding:12,borderRadius:12,marginBottom:8,backgroundColor:theme.cardElevated}}><Text style={{color:theme.text}}>{person?.full_name??'Patient'} · {device.device_name}</Text><Text style={{color:theme.subtitle,fontSize:12,marginTop:5}}>{point?`${point.live?'Live':'Last known'} · ${ageLabel(point.position.measured_at)} · ±${Math.round(point.position.accuracy_m??0)} m`:'Waiting for this watch’s location'}</Text></Pressable>;})}
          <Text style={[typeScale.caption,{color:theme.subtitle,marginBottom:12}]}>One shared safe zone applies to all patients. Watches without a location fix stay in the list.</Text></>:null}
        <View style={[styles.notice, { backgroundColor: `${palette.primary}12` }]}>
          <Ionicons name="watch-outline" size={21} color={palette.primaryDark} />
          <Text style={[styles.noticeText, { color: theme.text }]}>{`${watchFix?trackingSourceLabel(watchFix.location_source):'Waiting for location'}. ${watchFix?.location_source==='watch_gps'?'This fix comes from the watch’s satellite GPS.':'Hybrid tracking uses GPS, fused and network estimates. A phone-assisted estimate may represent the paired phone if it stays behind.'} ${gpsLive?'The marker updates as new estimates arrive.':'A last known marker does not establish the current position.'}`}</Text>
        </View>
        <Text style={[typeScale.caption,{color:theme.subtitle,marginTop:10}]}>Location fix: {ageLabel(watchFix?.measured_at)} · Watch upload: {ageLabel(galaxyWatch?.received_at)}</Text>
        {watchConnected&&!gpsLive?<FeatureMessage message="The watch is reaching the server, but it has no fresh location estimate. Enable Location on the watch and paired phone; satellite GPS also needs a clear sky view."/>:null}

        {galaxyWatch?.gps_status ? <Text style={[styles.noticeText, { color: theme.subtitle, marginTop: 12 }]}>{galaxyWatch.gps_status}</Text> : null}
        {loading ? <View style={styles.state}><ActivityIndicator color={palette.primary} /><Text style={[styles.stateText, { color: theme.subtitle }]}>Loading watch location…</Text></View> : null}
        {!loading && error ? <View style={styles.state}><Ionicons name="alert-circle-outline" size={34} color={palette.error} /><Text style={[styles.stateTitle, { color: theme.text }]}>Unable to load location</Text><Text style={[styles.stateText, { color: theme.subtitle }]}>{error}</Text></View> : null}
        {!loading && !error && !location ? <View style={styles.state}><Ionicons name="location-outline" size={38} color={theme.subtitle} /><Text style={[styles.stateTitle, { color: theme.text }]}>Waiting for location</Text><Text style={[styles.stateText, { color: theme.subtitle }]}>Open ElderCareAI Watch, allow precise Location and tap Start monitoring. Enable Location on the watch and paired phone for hybrid estimates. Keep internet enabled to share positions.</Text></View> : null}

        {track.error ? <Text style={[styles.noticeText,{color:theme.subtitle,marginTop:8}]}>{track.error}</Text> : null}
        {selecting?<FeatureMessage message="Tap the map to set the center of your safe zone, then save it below."/>:null}
        {mapPosition ? <>
          <View style={[styles.mapCard, { backgroundColor: theme.cardElevated }]}>
            <View style={styles.mapToolbar}>
              <Text style={[typeScale.subhead,{color:theme.text,flex:1}]}>Show map labels</Text>
              <Switch accessibilityLabel="Show map labels" value={showLabels} onValueChange={onLabelsChange} trackColor={{false:theme.border,true:palette.primaryDark}}/>
            </View>
            <LiveLocationMap key={primary?.id??'safe-zone-preview'} style={styles.map} position={mapPosition}
              points={watchFix?track.points:[]} live={primary?.live??false} patientName={primary?.name} patientPhotoUrl={primary?.photoUrl} showLabels={showLabels}
              patients={patientPoints.filter(point=>point.id!==primary?.id)} safeZone={overlay} selecting={selecting} onCoordinateSelect={point=>{setPicked(point);setSelecting(false);}} />
            {!location?<View style={styles.details}><FeatureMessage message="Showing available watch locations. The selected patient has no location yet."/></View>:<View style={styles.details}>
              <Text style={[styles.noticeText,{color:theme.subtitle}]}>Drag with one finger to move the map. Pinch with two fingers to zoom. Tap a marker for the patient’s latest location details, or tap Follow location to recenter.</Text>
              {location!.accuracy_m != null && location!.accuracy_m > 100 ? <Text style={[styles.noticeText,{color:palette.warning}]}>Approximate position. Small movements may be within the reported accuracy.</Text> : null}
              <View style={styles.detailRow}><Ionicons name="time-outline" size={18} color={palette.primaryDark} /><View><Text style={[styles.detailLabel, { color: theme.subtitle }]}>LAST RECORDED</Text><Text style={[styles.detailValue, { color: theme.text }]}>{relativeTime(location!.recorded_at)} • {new Date(location!.recorded_at).toLocaleString()}</Text></View></View>
              <View style={styles.detailRow}><Ionicons name="locate-outline" size={18} color={palette.accentDark} /><View><Text style={[styles.detailLabel, { color: theme.subtitle }]}>LOCATION UNCERTAINTY</Text><Text style={[styles.detailValue, { color: theme.text }]}>{location!.accuracy_m != null ? `Approximately ${Math.round(location!.accuracy_m)} meters` : 'Accuracy unavailable'}</Text></View></View>
              <Pressable onPress={openExternalMap} style={styles.openButton}><Ionicons name="navigate-outline" size={18} color="#FFFFFF" /><Text style={styles.openButtonText}>Open in OpenStreetMap</Text></Pressable>
            </View>}
          </View>
        </> : null}
        <View ref={zoneAnchor} collapsable={false} style={{marginTop:20}}><SafeZonePanel key={`${session.user.id}:${elderly?.elderly_id}`} care={zone} fix={watchFix} monitoring={galaxyWatch?.monitoring} picked={picked} onPreview={updatePreview} onPickRequest={()=>{setSelecting(true);scroll.current?.scrollTo({y:0,animated:true});}}/></View>
      </WalkthroughScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { minHeight: 74, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  back: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }, headerCopy: { flex: 1, marginLeft: 12 },
  title: { ...typeScale.sectionTitle }, subtitle: { marginTop: 2, ...typeScale.caption }, content: { padding: 18 },
  mapToolbar: {minHeight:48,paddingHorizontal:14,flexDirection:'row',alignItems:'center',gap:8},
  notice: { padding: 14, borderRadius: 14, flexDirection: 'row', alignItems: 'flex-start', gap: 10 }, noticeText: { flex: 1, ...typeScale.subhead },
  state: { minHeight: 320, alignItems: 'center', justifyContent: 'center', padding: 30 }, stateTitle: { marginTop: 10, ...typeScale.sectionTitle }, stateText: { marginTop: 7, ...typeScale.subhead, textAlign: 'center' },
  mapCard: { marginTop: 16, borderRadius: 14, overflow: 'hidden' }, map: { width: '100%', height: 360 }, mapFallback: { alignItems: 'center', justifyContent: 'center', padding: 24 }, details: { padding: 16, gap: 14 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 10 }, detailLabel: { ...typeScale.eyebrow }, detailValue: { marginTop: 2, fontSize: 13, fontFamily: fontFamily.semiBold },
  openButton: { minHeight: 48, borderRadius: 14, backgroundColor: palette.primaryDark, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }, openButtonText: { color: '#FFFFFF', fontSize: 12, fontFamily: fontFamily.semiBold },
});
