import AsyncStorage from '@react-native-async-storage/async-storage';
import {registerCarePush,refreshCarePushRegistration} from '@/src/lib/watch-push';
import {supabase} from '@/src/lib/supabase';

jest.mock('react-native',()=>({Platform:{OS:'android'}}));
jest.mock('expo-constants',()=>({__esModule:true,default:{expoConfig:{extra:{firebaseConfigured:true,eas:{projectId:'project'}}}}}));
jest.mock('expo-notifications',()=>({getExpoPushTokenAsync:jest.fn(async()=>({data:'ExpoPushToken[fixture]'}))}));
jest.mock('@react-native-async-storage/async-storage',()=>({__esModule:true,default:{getItem:jest.fn(),setItem:jest.fn(async()=>{}),removeItem:jest.fn(async()=>{})}}));
jest.mock('@/src/lib/notifications',()=>({cancelAllCareNotifications:jest.fn(async()=>{}),ensureNotificationPermission:jest.fn(async()=>true),hasNotificationPermission:jest.fn(async()=>true),initializeNotifications:jest.fn(async()=>{})}));
jest.mock('@/src/lib/supabase',()=>({supabase:{rpc:jest.fn(async()=>({error:null})),auth:{getSession:jest.fn()}}}));
const session=(id:string)=>({data:{session:{user:{id}}}});
beforeEach(()=>{jest.clearAllMocks();(supabase.auth.getSession as jest.Mock).mockReset().mockResolvedValue(session('caregiver'));});
test('registers the native token using the current caregiver and audible v2 channels',async()=>{
 await expect(registerCarePush('caregiver')).resolves.toBe(true);
 expect(supabase.rpc).toHaveBeenCalledWith('register_care_push_v2',expect.objectContaining({p_token:'ExpoPushToken[fixture]'}));
 expect(AsyncStorage.setItem).toHaveBeenCalledWith('eldercare:care-push-owner','caregiver');
});
test('does not register under a stale account after sign-out or account switching',async()=>{
 (supabase.auth.getSession as jest.Mock).mockResolvedValue(session('another-caregiver'));
 await expect(registerCarePush('caregiver')).rejects.toThrow('account changed');
 expect(supabase.rpc).not.toHaveBeenCalled();expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});
test('does not persist old ownership if the account changes during registration',async()=>{
 (supabase.auth.getSession as jest.Mock).mockResolvedValueOnce(session('caregiver')).mockResolvedValueOnce(session('another-caregiver'));
 await expect(registerCarePush('caregiver')).resolves.toBe(false);
 expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});
test('automatic refresh keeps phones that never opted in unregistered',async()=>{
 (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
 await expect(refreshCarePushRegistration('caregiver')).resolves.toBe(false);
 expect(supabase.rpc).not.toHaveBeenCalled();
});
