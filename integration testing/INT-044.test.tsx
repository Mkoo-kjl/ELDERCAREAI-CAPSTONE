import {render,waitFor} from '@testing-library/react-native';
import {CareNotificationObserver} from '@/src/components/CareNotificationObserver';
import * as Notifications from 'expo-notifications';
let mockLoading=true;
const mockSelect=jest.fn().mockResolvedValue(undefined);
jest.mock('@/src/providers/AuthProvider',()=>({useAuth:()=>({session:{user:{id:'caregiver'}},isLoading:false})}));
jest.mock('@/src/providers/PatientProvider',()=>({usePatientRoster:()=>({loading:mockLoading,selectPatient:mockSelect})}));
jest.mock('@/src/lib/notifications',()=>({initializeNotifications:async()=>{}}));
jest.mock('expo-router',()=>({router:{push:jest.fn()}}));
jest.mock('expo-notifications',()=>({getLastNotificationResponse:jest.fn(),clearLastNotificationResponse:jest.fn(),addNotificationResponseReceivedListener:jest.fn(()=>({remove:jest.fn()})),dismissNotificationAsync:jest.fn().mockResolvedValue(undefined)}));
test('a closed-app Patient 2 notification waits for the roster, then opens that patient instead of Patient 1',async()=>{
  mockLoading=true;
  (Notifications.getLastNotificationResponse as jest.Mock).mockReturnValue({notification:{request:{identifier:'second-patient-sos',content:{data:{elderly_id:'patient-2',url:'/alerts?tab=Emergency'}}}}});
  const view=await render(<CareNotificationObserver/>);
  expect(mockSelect).not.toHaveBeenCalled();expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();
  mockLoading=false;await view.rerender(<CareNotificationObserver/>);
  await waitFor(()=>expect(mockSelect).toHaveBeenCalledWith('patient-2','/alerts?tab=Emergency'));
  expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith('second-patient-sos');expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
});
