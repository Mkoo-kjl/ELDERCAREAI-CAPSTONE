import type {ZoneOverlay} from './safe-zone';
export type MapPosition = {
  latitude: number; longitude: number; accuracy_m: number | null; measured_at: string;
  location_source: 'watch_gps' | 'fused' | 'network';
};
export function validMapPosition(point: MapPosition) {
  return Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
    && Number.isFinite(Date.parse(point.measured_at)) && (point.accuracy_m == null || Number.isFinite(point.accuracy_m) && point.accuracy_m >= 0);
}
/** Keep live coordinates, accuracy and time from the same newest raw fix.
 * The route stream can be newer than the separately synchronized live snapshot.
 */
export function newestWatchPosition(snapshot:MapPosition|null,points:MapPosition[],now=Date.now()){
  let latest=snapshot&&validMapPosition(snapshot)&&Date.parse(snapshot.measured_at)<=now+10_000?snapshot:null;
  for(const point of points){
    if(!validMapPosition(point)||Date.parse(point.measured_at)>now+10_000)continue;
    if(!latest||Date.parse(point.measured_at)>Date.parse(latest.measured_at))latest=point;
  }
  return latest;
}
export function distanceMeters(a: MapPosition, b: MapPosition) {
  const rad = Math.PI / 180, lat = (b.latitude-a.latitude)*rad, lng = (b.longitude-a.longitude)*rad;
  const h = Math.sin(lat/2)**2 + Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(lng/2)**2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0,1-h)));
}
/** Keep raw samples in storage; draw movement only after it exceeds GPS uncertainty.
 * Three coherent fixes over eight seconds reject single spikes and indoor drift.
 * Rejected fixes still advance freshness and enlarge the displayed uncertainty.
 */
export function stabilizedWatchTrack(points:MapPosition[]){
  const ordered=points.filter(validMapPosition).sort((a,b)=>Date.parse(a.measured_at)-Date.parse(b.measured_at));
  const output:MapPosition[]=[];let anchor:MapPosition|null=null,pending:MapPosition|null=null,count=0;
  let lastTime=-Infinity;
  for(const point of ordered){
    const time=Date.parse(point.measured_at);if(time<=lastTime)continue;lastTime=time;
    if(anchor&&(anchor.accuracy_m??1000)>50&&(point.accuracy_m??1000)<=50){anchor=null;}
    if(!anchor||Date.parse(point.measured_at)-Date.parse(anchor.measured_at)>120000){anchor=point;pending=null;count=0;}
    else{
      const distance=distanceMeters(anchor,point),deadband=Math.max(8,1.5*Math.max(anchor.accuracy_m??100,point.accuracy_m??100));
      const refining=(point.accuracy_m??1000)<(anchor.accuracy_m??1000)*0.5&&distance>Math.max(3,point.accuracy_m??1000);
      if((distance>deadband||refining)&&(point.accuracy_m??1000)<=50){
        if(!pending||pending.location_source!==point.location_source||distanceMeters(pending,point)>Math.max(15,2*(point.accuracy_m??10))){pending=point;count=1;}else count++;
        if(count>=3&&Date.parse(point.measured_at)-Date.parse(pending.measured_at)>=8000){anchor=point;pending=null;count=0;}
      }else{pending=null;count=0;}
    }
    output.push({...point,latitude:anchor.latitude,longitude:anchor.longitude,accuracy_m:point.accuracy_m==null?null:Math.max(point.accuracy_m,distanceMeters(anchor,point))});
    // Use receipt freshness for gap detection without walking the stationary anchor.
    anchor={...anchor,measured_at:point.measured_at};
  }
  return output;
}
/** Filtered trail endpoint. Live markers use newestWatchPosition. */
export function stabilizedWatchPosition(snapshot:MapPosition|null,points:MapPosition[],now=Date.now()){
  return stabilizedWatchTrack([...points,...(snapshot?[snapshot]:[])].filter(point=>Date.parse(point.measured_at)<=now+10000)).at(-1)??null;
}
/** Break the trail at source switches, poor accuracy, long gaps and implausible jumps. */
export function routeSegments(points: MapPosition[]) {
  const ordered = stabilizedWatchTrack(points).slice(-500);
  const segments: number[][][] = []; let previous: MapPosition | null = null; let line: number[][] = [];
  for (const point of ordered) {
    if ((point.accuracy_m ?? 1000) > 100) { previous = null; line = []; continue; }
    const elapsed = previous ? (Date.parse(point.measured_at)-Date.parse(previous.measured_at))/1000 : 0;
    if (previous && elapsed === 0) continue;
    if (!previous || elapsed > 30 || point.location_source !== previous.location_source || distanceMeters(previous,point) > Math.max(100,elapsed*35 + (point.accuracy_m ?? 0) + (previous.accuracy_m ?? 0))) {
      line = []; segments.push(line);
    }
    if(!previous||distanceMeters(previous,point)>0.5)line.push([point.latitude,point.longitude]); previous = point;
  }
  return segments.filter((segment)=>segment.length>1);
}
export type PatientMapPoint={id:string;name:string;position:MapPosition;live:boolean;photoUrl?:string|null};
function mapPhotoUrl(value:unknown){
  if(typeof value!=='string')return null;
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}
export function mapPayload(position: MapPosition, points: MapPosition[], live: boolean, safeZone:ZoneOverlay|null=null,selecting=false,patientName?:string,patients:PatientMapPoint[]=[],presentation?:{showLabels:boolean;patientPhotoUrl?:string|null}) {
  return { position, segments: routeSegments([...points, position]), live, safeZone,selecting,...(patientName?{patientName}:{}),...(patients.length?{patients:patients.filter(patient=>validMapPosition(patient.position)).map(patient=>({...patient,photoUrl:mapPhotoUrl(patient.photoUrl)}))}:{}),...(presentation?{showLabels:presentation.showLabels,patientPhotoUrl:mapPhotoUrl(presentation.patientPhotoUrl)}:{}) };
}
export function liveMapHtml(initial: MapPosition, compact = false) {
  const serialized = JSON.stringify(initial).replace(/</g,String.fromCharCode(92)+'u003c');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>html,body,#map{height:100%;width:100%;margin:0;background:#e4eeeb}#map{touch-action:none;overscroll-behavior:none}.leaflet-control-attribution{font-size:8px}.pin{width:16px;height:16px;border:3px solid white;border-radius:50%;background:#397F88;box-shadow:0 1px 8px #17232166}.stale{background:#65736E}.patient-pin{box-sizing:border-box;width:44px;height:44px;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;color:white;font:bold 13px Arial;border:3px solid white}.patient-pin img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none}.patient-pin.stale{border-color:#ACBDB6;filter:saturate(.55)}.patient-label{font:600 11px/15px Arial;max-width:150px;white-space:normal;text-align:center;border-radius:8px;padding:5px 8px}</style>
<script>window.report=function(type,value){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify({type,value}));};window.mapFailed=function(){window.report('error','Map could not load. Check internet and retry.');};</script>
</head><body><div id="map"></div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" onerror="window.mapFailed()"></script><script>
try {
if(typeof L==='undefined')throw Error('Map library unavailable');
let latest=${serialized};let following=true;let animation=0;
const interactive=${!compact};
const map=L.map('map',{zoomControl:interactive,dragging:interactive,scrollWheelZoom:interactive,doubleClickZoom:interactive,touchZoom:interactive,boxZoom:interactive,keyboard:interactive}).setView([latest.latitude,latest.longitude],${compact ? 15 : 17});
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
const marker=L.marker([latest.latitude,latest.longitude],{icon:L.divIcon({className:'',html:'<div class="pin"></div>',iconSize:[22,22],iconAnchor:[11,11]})}).addTo(map);
const circle=L.circle([latest.latitude,latest.longitude],{interactive:false,radius:Math.max(latest.accuracy_m||1,1),color:'#397F88',weight:1,fillOpacity:.09}).addTo(map);
const trail=L.layerGroup().addTo(map);
const zoneLayer=L.layerGroup().addTo(map);let selecting=false;let zoneSignature='';
const patientLayer=L.layerGroup().addTo(map),patientMarkers=Object.create(null);let patients=[],overviewShown=false;
const appearances=new WeakMap(),labels=new WeakMap();let zoneArea=null;
function patientIcon(layer,name,photo,color,live){
 if(!layer.setIcon)return;const signature=JSON.stringify([name,photo,live]);if(appearances.get(layer)===signature)return;appearances.set(layer,signature);
 const avatar=document.createElement('div');avatar.className='pin patient-pin'+(live?'':' stale');avatar.style.backgroundColor=color;avatar.setAttribute('aria-label',name+(live?'':' · last known'));
 const initials=document.createElement('span');initials.textContent=String(name||'?').trim().split(/\\s+/).slice(0,2).map(function(word){return word.charAt(0);}).join('').toUpperCase();avatar.appendChild(initials);
 if(typeof photo==='string'&&photo.startsWith('https://')){const img=document.createElement('img');img.alt='';img.referrerPolicy='no-referrer';img.style.display='none';img.onload=function(){img.style.display='block';};img.onerror=function(){img.style.display='none';};img.src=photo;avatar.appendChild(img);}
 layer.setIcon(L.divIcon({className:'',html:avatar,iconSize:[44,44],iconAnchor:[22,22]}));
}
function setLabel(layer,text,options,visible){
 if(!layer.bindTooltip)return;
 if(!visible){if(labels.has(layer)){layer.unbindTooltip();labels.delete(layer);}return;}
 const signature=JSON.stringify([text,options]);if(labels.get(layer)===signature)return;
 const tag=document.createElement('span');tag.textContent=text;
 layer.bindTooltip(tag,Object.assign({permanent:true,className:'patient-label'},options));labels.set(layer,signature);
}
window.showAllPatients=function(){const coordinates=patients.map(function(patient){return [patient.position.latitude,patient.position.longitude];});coordinates.push([latest.latitude,latest.longitude]);if(coordinates.length>1){following=false;map.fitBounds(coordinates,{padding:[45,45],maxZoom:17});window.report('follow',false);}};
marker.on('click',function(event){if(selecting&&event.latlng)window.report('coordinate',{latitude:event.latlng.lat,longitude:event.latlng.lng});});
map.on('click',function(event){if(selecting&&event.latlng)window.report('coordinate',{latitude:event.latlng.lat,longitude:event.latlng.lng});});
function pauseFollowing(){if(following){following=false;window.report('follow',false);}}
map.on('dragstart',pauseFollowing);
map.on('zoomstart',pauseFollowing);
window.followLatest=function(){following=true;map.panTo([latest.latitude,latest.longitude]);window.report('follow',true);};
window.updatePosition=function(payload){
 if(!!payload.selecting&&!selecting){following=false;map.closePopup();window.report('follow',false);}
 selecting=!!payload.selecting;
 const showLabels=payload.showLabels!==false;
 if(payload.patientName){patientIcon(marker,payload.patientName,payload.patientPhotoUrl,'#397F88',payload.live);setLabel(marker,payload.patientName+(payload.live?'':' · last known'),{direction:'top',offset:[0,-24]},showLabels);}
 patients=payload.patients||[];const present={};
 patients.forEach(function(patient,index){
  const point=patient.position;if(!point||!Number.isFinite(point.latitude)||Math.abs(point.latitude)>90||!Number.isFinite(point.longitude)||Math.abs(point.longitude)>180)return;
  present[patient.id]=true;let peer=patientMarkers[patient.id];
  if(!peer){peer=L.marker([point.latitude,point.longitude],{icon:L.divIcon({className:'',html:'<div class="pin" style="background:#7758A6"></div>',iconSize:[22,22],iconAnchor:[11,11]})}).addTo(patientLayer);patientMarkers[patient.id]=peer;peer.on('click',function(event){if(selecting&&event.latlng)window.report('coordinate',{latitude:event.latlng.lat,longitude:event.latlng.lng});});}
  peer.setLatLng([point.latitude,point.longitude]);patientIcon(peer,patient.name,patient.photoUrl,'#7758A6',patient.live);
  setLabel(peer,patient.name+(patient.live?'':' · last known'),{direction:['bottom','left','right'][index%3],offset:[0,24]},showLabels);
  const popup=document.createElement('div');popup.textContent=patient.name+' · '+new Date(point.measured_at).toLocaleString()+' · ±'+Math.round(point.accuracy_m||0)+'m';if(selecting)peer.unbindPopup();else peer.bindPopup(popup);
 });
 Object.keys(patientMarkers).forEach(function(id){if(!present[id]){patientLayer.removeLayer(patientMarkers[id]);delete patientMarkers[id];}});
 if(selecting)marker.unbindPopup();
 const zone=payload.safeZone;const signature=JSON.stringify(zone||null);
 if(signature!==zoneSignature){zoneLayer.clearLayers();zoneArea=null;zoneSignature=signature;
      if(zone&&Number.isFinite(zone.latitude)&&Number.isFinite(zone.longitude)&&Number.isFinite(zone.radius_m)&&zone.radius_m>=10&&zone.radius_m<=5000){
   const area=L.circle([zone.latitude,zone.longitude],{interactive:false,radius:zone.radius_m,color:zone.enabled===false?'#65736E':'#3C704A',weight:2,dashArray:'6 4',fillOpacity:.08}).addTo(zoneLayer);
   zoneArea=area;
   const label=document.createElement('div');label.textContent=zone.name+' · '+zone.radius_m+' m'+(zone.enabled===false?' · Paused':'');area.bindPopup(label);
  }
 }
 if(zoneArea&&zone)setLabel(zoneArea,zone.name+' · Shared safe zone',{direction:'center'},showLabels);
 const point=payload.position;if(Date.parse(point.measured_at)<Date.parse(latest.measured_at))return;
 const old=marker.getLatLng();const target=[point.latitude,point.longitude];
 const smooth=map.distance(old,target)<150&&point.location_source===latest.location_source;
 const moved=point.latitude!==latest.latitude||point.longitude!==latest.longitude;
 latest=point;if(moved)cancelAnimationFrame(animation);
 circle.setRadius(Math.max(point.accuracy_m||1,1));
 const label=document.createElement('div');label.textContent=(payload.patientName?payload.patientName+' · ':'')+(point.location_source==='watch_gps'?'Watch satellite GPS':point.location_source==='fused'?'Fused location (may use paired phone)':'Network location')+' · '+new Date(point.measured_at).toLocaleString()+' · ±'+Math.round(point.accuracy_m||0)+'m';if(!selecting)marker.bindPopup(label);
 const element=marker.getElement();if(element){const pin=element.querySelector('.pin');if(pin)pin.classList.toggle('stale',!payload.live);}
 if(moved&&smooth){let start=null;let delta=((point.longitude-old.lng+540)%360)-180;
  const frame=function(time){if(start===null)start=time;const fraction=Math.min(1,(time-start)/650);const eased=fraction*(2-fraction);const position=[old.lat+(point.latitude-old.lat)*eased,old.lng+delta*eased];marker.setLatLng(position);circle.setLatLng(position);if(fraction<1)animation=requestAnimationFrame(frame);};animation=requestAnimationFrame(frame);
 }else if(moved){marker.setLatLng(target);circle.setLatLng(target);}
 trail.clearLayers();(payload.segments||[]).forEach(function(segment){L.polyline(segment,{interactive:false,color:'#397F88',weight:3,opacity:.7}).addTo(trail);});
 if(!overviewShown&&patients.length&&!selecting){overviewShown=true;if(following)window.showAllPatients();}
 else if(following&&moved)map.panTo(target,{animate:true,duration:.65});
};
map.whenReady(function(){window.report('ready',true);});setTimeout(function(){map.invalidateSize();},100);
}catch(error){window.mapFailed();}
</script></body></html>`;
}
