import {useEffect,useRef,useState} from 'react';
import {api,available,query} from '../api/client';
import {currentFrom,mergeLive,type LiveSteps} from './steps';

const ACTIVE=1500,IDLE=3000,ABSENT=20000;
/** The open chat read from its transcript, so steps and replies appear while Claude works, wherever it was started. */
export function useLiveSteps({chat,enabled,visible,running,runSince,nudge}:{chat?:string;enabled:boolean;visible:boolean;running:boolean;runSince?:string;nudge:number}){
 const [state,setState]=useState<{chat:string;live:LiveSteps}>(),latest=useRef<{chat:string;live:LiveSteps}|undefined>(undefined),wake=useRef<()=>void>(()=>{});
 const args=useRef({running,runSince});args.current={running,runSince};
 useEffect(()=>{
  if(!chat||!enabled||!visible)return;
  let stopped=false,busy=false,again=false,timer:ReturnType<typeof setTimeout>|undefined;
  const read=async()=>{
   if(stopped||document.hidden)return;
   if(busy){again=true;return}
   clearTimeout(timer);busy=true;let wait=IDLE;
   try{
    const held=latest.current?.chat===chat?latest.current.live:undefined,{running,runSince}=args.current;
    if(available('/api/steps')){
     const value=await api(query('/api/steps',{key:chat,...(held?.revision&&held.turns?{revision:held.revision,have:String(currentFrom(held.turns))}:{}),...(running&&runSince?{run_since:runSince}:{})}),undefined,AbortSignal.timeout(20000));
     if(stopped)return;
     const {unchanged,ok,...rest}=value,live=mergeLive(held,rest);
     // An unchanged answer keeps the same object, so an idle chat is never drawn again.
     if(!held||JSON.stringify({...held,turns:0})!==JSON.stringify({...live,turns:0})){latest.current={chat,live};setState(latest.current)}
     wait=live.working||running||live.background?.length?ACTIVE:live.supported?IDLE:ABSENT;
    }else wait=ABSENT;
   }catch{}finally{busy=false;if(!stopped){timer=setTimeout(read,again?200:wait);again=false}}
  };
  wake.current=()=>void read();void read();
  document.addEventListener('visibilitychange',read);
  return()=>{stopped=true;clearTimeout(timer);wake.current=()=>{};document.removeEventListener('visibilitychange',read)};
 },[chat,enabled,visible]);
 // A step that starts or ends in Library's own run is worth reading at once.
 useEffect(()=>{const timer=setTimeout(()=>wake.current(),250);return()=>clearTimeout(timer)},[nudge,running]);
 // A hidden panel only stops reading: what it showed stays, so opened lines are still open on return.
 return state&&state.chat===chat&&enabled?state.live:undefined;
}
