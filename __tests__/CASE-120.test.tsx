import AsyncStorage from '@react-native-async-storage/async-storage';
import {disconnectSamsungHealth,getCaregiverSamsungLinks,syncAllSamsungHealth} from '@/src/lib/samsung-health-sync';
const mockRead=jest.fn().mockResolvedValue({records:[],cursor:null});
let mockUser='caregiver';
jest.mock('@/modules/samsung-health',()=>({__esModule:true,default:{readPage:(...args:unknown[])=>mockRead(...args)}}));
jest.mock('@/src/lib/supabase',()=>({supabase:{
  auth:{getSession:async()=>({data:{session:{user:{id:mockUser},access_token:'fixture'}}})},
  functions:{invoke:jest.fn().mockResolvedValue({data:{unlinked:true},error:null})},
}}));
beforeEach(async()=>{
  mockUser='caregiver';await AsyncStorage.clear();
  for(const [user,patient,source] of [['caregiver','patient-1','watch-6'],['caregiver','patient-2','watch-4'],['other-user','foreign','foreign-watch']])await AsyncStorage.setItem(`eldercare:samsung-health-link:${user}:${patient}`,JSON.stringify({userId:user,elderlyId:patient,sourceId:source,sourceName:source,sleep:true,oxygen:false}));
});
test('all explicitly linked patients import their own sources independently of the dashboard selection',async()=>{
  expect((await getCaregiverSamsungLinks('caregiver')).map(link=>link.elderlyId)).toEqual(['patient-1','patient-2']);
  await syncAllSamsungHealth();
  expect(mockRead).toHaveBeenCalledTimes(2);expect(mockRead.mock.calls.map(call=>call[1])).toEqual(['watch-6','watch-4']);
  expect(await AsyncStorage.getItem('samsung-health-last-sync:caregiver:patient-1')).toBeTruthy();expect(await AsyncStorage.getItem('samsung-health-last-sync:caregiver:patient-2')).toBeTruthy();
});
test('unlinking one patient preserves the other patient’s import source',async()=>{
  await disconnectSamsungHealth('caregiver','patient-2');
  expect((await getCaregiverSamsungLinks('caregiver')).map(link=>link.elderlyId)).toEqual(['patient-1']);
  await syncAllSamsungHealth();expect(mockRead.mock.calls.map(call=>call[1])).toEqual(['watch-6']);
});
test('a different caregiver never imports the former account’s sources',async()=>{
  mockUser='other-user';await syncAllSamsungHealth();
  expect(mockRead).toHaveBeenCalledTimes(1);expect(mockRead.mock.calls[0][1]).toBe('foreign-watch');
});
