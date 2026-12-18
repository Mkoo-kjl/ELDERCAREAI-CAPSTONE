import {Redirect,router,useLocalSearchParams} from 'expo-router';
import {ActivityIndicator,Alert,Pressable,ScrollView,View,useColorScheme} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {AppText as Text} from '@/src/components/AppText';
import {usePatientRoster} from '@/src/providers/PatientProvider';
import {getTheme,palette} from '@/src/theme/colors';
import {typeScale} from '@/src/theme/typography';
export default function PatientsScreen(){
  const roster=usePatientRoster(),theme=getTheme(useColorScheme()==='dark'),insets=useSafeAreaInsets();
  const {onboarding}=useLocalSearchParams<{onboarding?:string}>();
  if(!roster?.owner)return <Redirect href="/login"/>;
  const choose=(id:string,href='/home')=>void roster.selectPatient(id,href).catch(error=>Alert.alert('Patient could not change',error.message));
  return <ScrollView style={{flex:1,backgroundColor:theme.background}} contentContainerStyle={{padding:20,paddingTop:insets.top+20,paddingBottom:insets.bottom+30,gap:16}}>
    <Pressable accessibilityRole="button" onPress={()=>router.back()} style={{minHeight:44,justifyContent:'center'}}><Text style={{color:palette.primaryDark}}>‹ Back</Text></Pressable>
    <Text style={[typeScale.screenTitle,{color:theme.text}]}>Patients</Text><Text style={{color:theme.subtitle}}>Each patient has their own watch, vitals, care plan, Elle conversations and emergency contacts. All patients share one safe zone.</Text>
    {roster.loading?<ActivityIndicator color={palette.primaryDark}/>:null}
    {roster.error?<View><Text accessibilityRole="alert" style={{color:palette.error}}>{roster.error}</Text><Pressable onPress={()=>void roster.refreshPatients().catch(()=>undefined)}><Text style={{color:palette.primaryDark,padding:12}}>Retry</Text></Pressable></View>:null}
    {roster.patients.map((patient,index)=>{
      const watch=roster.watches.find(device=>device.elderly_id===patient.elderly_id);
      return <View key={patient.elderly_id} style={{padding:18,borderRadius:16,backgroundColor:theme.cardElevated,gap:10}}>
        <Text style={[typeScale.sectionTitle,{color:theme.text}]}>{index+1}. {patient.full_name}</Text>
        <Text style={{color:theme.subtitle}}>{roster.selectedId===patient.elderly_id?'Selected patient · ':''}{watch?`${watch.device_name} paired`:'No watch paired'}</Text>
        <View style={{flexDirection:'row',flexWrap:'wrap',gap:12}}>
          <Pressable accessibilityRole="button" onPress={()=>choose(patient.elderly_id)} style={{minHeight:44,justifyContent:'center'}}><Text style={{color:palette.primaryDark}}>View patient</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={()=>router.push({pathname:'/setup/elderly',params:{mode:'edit',patientId:patient.elderly_id}})} style={{minHeight:44,justifyContent:'center'}}><Text style={{color:palette.primaryDark}}>Edit profile</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={()=>choose(patient.elderly_id,`/setup/fitness?mode=edit${onboarding?'&onboarding=1':''}`)} style={{minHeight:44,justifyContent:'center'}}><Text style={{color:palette.primaryDark}}>{watch?'Change watch':'Connect watch'}</Text></Pressable>
        </View>
      </View>;
    })}
    {!roster.loading&&!roster.patients.length?<Text style={{color:theme.subtitle}}>Add the first patient to begin.</Text>:null}
    <Pressable accessibilityRole="button" onPress={()=>router.push({pathname:'/setup/elderly',params:{mode:'add',...(onboarding?{onboarding:'1'}:{})}})} style={{padding:17,minHeight:50,borderRadius:14,backgroundColor:palette.primaryDark}}><Text style={{color:'white',textAlign:'center'}}>+ Add elderly patient</Text></Pressable>
    {onboarding&&roster.patients.length?<Pressable accessibilityRole="button" onPress={()=>router.replace('/setup/fitness')} style={{padding:17,minHeight:50,borderRadius:14,backgroundColor:theme.cardElevated}}><Text style={{color:palette.primaryDark,textAlign:'center'}}>Continue setup</Text></Pressable>:null}
  </ScrollView>;
}
