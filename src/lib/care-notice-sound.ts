import {Vibration} from 'react-native';

type NoticePlayer={seekTo:(seconds:number)=>Promise<void>;play:()=>void;pause:()=>void;loop?:boolean};
let activeStop:(()=>void)|null=null;

export function stopCareNoticeSound(){
  activeStop?.();
  activeStop=null;
  Vibration.cancel();
}

/** A dismissed popup must not start playing when an earlier seek finishes. */
export function playCareNoticeSound(player:NoticePlayer,{repeat=false}:{repeat?:boolean}={}){
  stopCareNoticeSound();
  let stopped=false;
  const stop=()=>{
    if(stopped)return;
    stopped=true;
    try{player.pause();player.loop=false;}catch{/* The native player may already have been released. */}
    Vibration.cancel();
    if(activeStop===stop)activeStop=null;
  };
  activeStop=stop;
  // Urgent popup tones repeat until acknowledged; ordinary reminders play once.
  player.loop=repeat;
  void player.seekTo(0).then(()=>{if(!stopped)player.play();}).catch(()=>undefined);
  return stop;
}
