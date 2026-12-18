import {observeCarePushRegistration} from '@/src/lib/care-push-registration';

const settle=async()=>{await Promise.resolve();await Promise.resolve();};
function setup(refresh=jest.fn(async()=>true)){
  let resume=()=>{},token=()=>{};
  const stopResume=jest.fn(),stopToken=jest.fn();
  const stop=observeCarePushRegistration({refresh,onResume:callback=>{resume=callback;return stopResume;},onTokenChange:callback=>{token=callback;return stopToken;}});
  return{refresh,stop,resume:()=>resume(),token:()=>token(),stopResume,stopToken};
}
test('registers on mount, resume and native push token rotation',async()=>{
  const x=setup();await settle();expect(x.refresh).toHaveBeenCalledTimes(1);
  x.resume();await settle();x.token();await settle();expect(x.refresh).toHaveBeenCalledTimes(3);x.stop();
});
test('token changes during an in-flight registration cause one follow-up, without parallel registration',async()=>{
  let release=()=>{};
  const refresh=jest.fn(()=>new Promise<boolean>(resolve=>{release=()=>resolve(true);}));
  const x=setup(refresh);x.token();x.token();x.resume();expect(refresh).toHaveBeenCalledTimes(1);
  release();await settle();expect(refresh).toHaveBeenCalledTimes(2);x.stop();release();await settle();
});
test('sign-out cleanup unsubscribes and cancels queued refreshes',async()=>{
  let release=()=>{};
  const refresh=jest.fn(()=>new Promise<boolean>(resolve=>{release=()=>resolve(true);}));
  const x=setup(refresh);x.token();x.stop();x.resume();x.token();release();await settle();
  expect(refresh).toHaveBeenCalledTimes(1);expect(x.stopResume).toHaveBeenCalledTimes(1);expect(x.stopToken).toHaveBeenCalledTimes(1);
});
test('an offline registration failure retries on the next resume',async()=>{
  const refresh=jest.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValue(true);
  const x=setup(refresh);await settle();x.resume();await settle();expect(refresh).toHaveBeenCalledTimes(2);x.stop();
});
