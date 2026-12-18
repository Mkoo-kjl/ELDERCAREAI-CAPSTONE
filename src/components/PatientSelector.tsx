import {useEffect,useRef,useState} from 'react';
import {AccessibilityInfo,Alert,Image,PixelRatio,Pressable,ScrollView,StyleSheet,View,useColorScheme,useWindowDimensions,type LayoutChangeEvent} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {LinearGradient} from 'expo-linear-gradient';
import {router} from 'expo-router';
import {AppText as Text} from './AppText';
import {usePatientRoster} from '@/src/providers/PatientProvider';
import type {ElderlyProfile} from '@/src/providers/HealthDataProvider';
import {getTheme,palette} from '@/src/theme/colors';
import {typeScale} from '@/src/theme/typography';

export function PatientSelector({patient,carousel=false,destination='/home'}:{patient:ElderlyProfile|null;carousel?:boolean;destination?:string|null}){
  const roster=usePatientRoster(),isDark=useColorScheme()==='dark',theme=getTheme(isDark);
  const {width:windowWidth,fontScale}=useWindowDimensions();
  const patients=roster?.patients.length?roster.patients:patient?[patient]:[];
  const index=Math.max(0,patients.findIndex(item=>item.elderly_id===(roster?.selectedId??patient?.elderly_id)));
  const scroll=useRef<ScrollView>(null),[width,setWidth]=useState(0),[reducedMotion,setReducedMotion]=useState(false);
  const initialOffset=useRef({x:0,y:0});
  const alignedContentWidth=useRef(0);
  const lastWidth=useRef(0),settledIndex=useRef(index),dragging=useRef(false),selectedIndex=useRef(index);
  selectedIndex.current=index;
  useEffect(()=>{
    let active=true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value=>{if(active)setReducedMotion(value);}).catch(()=>undefined);
    const listener=AccessibilityInfo.addEventListener('reduceMotionChanged',setReducedMotion);
    return()=>{active=false;listener.remove();};
  },[]);
  useEffect(()=>{
    if(!width||dragging.current)return;
    const resized=lastWidth.current!==width;
    if(resized||settledIndex.current!==index)scroll.current?.scrollTo({x:index*width,y:0,animated:!resized&&!reducedMotion});
    lastWidth.current=width;settledIndex.current=index;
  },[index,width,reducedMotion]);
  const choose=(at:number)=>{
    const next=patients[at];
    if(!next||!roster||next.elderly_id===roster.selectedId)return;
    void roster.selectPatient(next.elderly_id,carousel?null:destination).catch(error=>{
      scroll.current?.scrollTo({x:selectedIndex.current*width,y:0,animated:!reducedMotion});
      Alert.alert('Patient could not change',error.message);
    });
  };
  const chooseWithArrow=(at:number)=>{dragging.current=false;choose(at);};
  if(!patients.length)return null;
  const measure=(event:LayoutChangeEvent)=>{
    const measured=PixelRatio.roundToNearestPixel(event.nativeEvent.layout.width);
    if(measured<=0||measured===width)return;
    dragging.current=false;
    initialOffset.current={x:selectedIndex.current*measured,y:0};
    lastWidth.current=0;
    alignedContentWidth.current=0;
    setWidth(measured);
  };
  const renderCard=(item:ElderlyProfile)=>{
    const facts=[
      ['age',item.age!=null?`${item.age} yrs`:null],['gender',item.gender],
      ['weight',item.weight_kg?`${item.weight_kg} kg`:null],['height',item.height_cm?`${item.height_cm} cm`:null],['blood',item.blood_type],
    ];
    const photoWidth=(width||windowWidth)<300||fontScale>=1.35?70:96;
    return <LinearGradient colors={isDark?[theme.cardElevated,theme.cardElevated]:[palette.mintSurface,palette.aquaSurface]} style={styles.card}>
      <View style={[styles.photo,{width:photoWidth,backgroundColor:theme.card}]}>
        {item.photo_url?<Image source={{uri:item.photo_url}} accessibilityLabel={`${item.full_name}'s photo`} resizeMode="cover" style={StyleSheet.absoluteFillObject}/>:<Ionicons name="person-outline" size={40} color={palette.primaryDark}/>}
      </View>
      <View style={styles.copy}>
        <Text style={[typeScale.eyebrow,{color:palette.primaryDark}]}>TODAY’S CARE</Text>
        <Text numberOfLines={3} style={[typeScale.sectionTitle,styles.name,{color:theme.text}]}>{item.full_name||'Patient name not set'}</Text>
        <View style={styles.pills}>
          {facts.map(([key,value])=>value?<View key={key} style={[styles.pill,{backgroundColor:theme.cardElevated}]}><Text style={[typeScale.caption,{color:theme.text}]}>{value}</Text></View>:null)}
        </View>
      </View>
    </LinearGradient>;
  };
  return <View style={{marginTop:carousel?16:0,marginBottom:carousel?0:12}}>
    {carousel?<View testID="patient-carousel-viewport" onLayout={measure} style={styles.viewport}>
      {width>0?<ScrollView key={width} ref={scroll} testID="patient-carousel" style={{width}} horizontal pagingEnabled snapToInterval={width} snapToAlignment="start" contentOffset={initialOffset.current}
        contentInsetAdjustmentBehavior="never" bounces={false} overScrollMode="never" disableIntervalMomentum scrollEnabled={patients.length>1}
        showsHorizontalScrollIndicator={false} decelerationRate="fast" contentContainerStyle={{alignItems:'stretch'}} onScrollBeginDrag={()=>{dragging.current=true;}}
        onContentSizeChange={contentWidth=>{
          if(!dragging.current&&contentWidth!==alignedContentWidth.current&&Math.abs(contentWidth-patients.length*width)<1){
            alignedContentWidth.current=contentWidth;
            scroll.current?.scrollTo({x:selectedIndex.current*width,y:0,animated:false});
          }
        }}
        onMomentumScrollEnd={event=>{
          if(!dragging.current)return;
          dragging.current=false;
          const at=Math.max(0,Math.min(patients.length-1,Math.round(event.nativeEvent.contentOffset.x/width)));
          settledIndex.current=at;
          choose(at);
        }}>
        {patients.map((item,at)=><View testID={`patient-page:${item.elderly_id}`} key={item.elderly_id} style={[styles.page,{width}]}
          accessibilityElementsHidden={at!==index} importantForAccessibility={at===index?'auto':'no-hide-descendants'}>
          {renderCard(item)}
        </View>)}
      </ScrollView>:renderCard(patients[index])}
    </View>:<Text style={[typeScale.sectionTitle,{color:theme.text}]}>{patient?.full_name??'Choose a patient'}</Text>}
    <View style={styles.controls}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous patient" disabled={index===0} onPress={()=>chooseWithArrow(index-1)} style={[styles.arrow,{opacity:index===0?0.3:1}]}><Ionicons name="chevron-back" size={21} color={palette.primaryDark}/></Pressable>
      <Text accessibilityLiveRegion="polite" style={[typeScale.caption,styles.counter,{color:theme.subtitle}]}>{`Patient ${index+1} of ${patients.length}${patients.length>1&&carousel?' · swipe to switch':''}`}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Next patient" disabled={index===patients.length-1} onPress={()=>chooseWithArrow(index+1)} style={[styles.arrow,{opacity:index===patients.length-1?0.3:1}]}><Ionicons name="chevron-forward" size={21} color={palette.primaryDark}/></Pressable>
      {roster?<Pressable accessibilityRole="button" onPress={()=>router.push('/patients')} style={styles.arrow}><Ionicons name="people-outline" size={22} color={palette.primaryDark}/><Text style={{color:palette.primaryDark,fontSize:12}}>Manage</Text></Pressable>:null}
    </View>
  </View>;
}
const styles=StyleSheet.create({
  viewport:{borderRadius:16,overflow:'hidden',minHeight:176},
  page:{flexShrink:0,overflow:'hidden'},
  card:{flex:1,minHeight:176,flexDirection:'row',borderRadius:16,overflow:'hidden'},
  photo:{flexShrink:0,minHeight:176,alignSelf:'stretch',justifyContent:'center',alignItems:'center'},
  copy:{flex:1,minWidth:0,justifyContent:'center',padding:14},
  name:{marginVertical:8},
  pills:{flexDirection:'row',flexWrap:'wrap',gap:5},
  pill:{maxWidth:'100%',paddingHorizontal:7,paddingVertical:4,borderRadius:7},
  controls:{flexDirection:'row',flexWrap:'wrap',alignItems:'center',justifyContent:'center',gap:5},
  counter:{flexShrink:1,textAlign:'center'},
  arrow:{minWidth:44,minHeight:48,flexDirection:'row',gap:4,alignItems:'center',justifyContent:'center'},
});
