import type {WatchLiveState} from './galaxy-watch';

type WatchOwner={id:string;elderly_id:string;expires_at:string};
/** Validate the pair together: two individually valid IDs can still be mismatched. */
export function ownsWatchState(state:WatchLiveState,watches:WatchOwner[],now=Date.now()){
  return watches.some(watch=>watch.id===state.device_id&&watch.elderly_id===state.elderly_id&&Date.parse(watch.expires_at)>now);
}
export function newerWatchState(next:WatchLiveState,previous?:WatchLiveState){
  const time=Date.parse(next.received_at);
  return Number.isFinite(time)&&(!previous||time>=Date.parse(previous.received_at));
}
