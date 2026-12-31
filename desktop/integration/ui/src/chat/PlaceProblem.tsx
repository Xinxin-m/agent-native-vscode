import {useEffect,useRef} from 'react';
import {api} from '../api/client';
import {placeProblem} from '../navigation/accountRows';

export function usePlaceProblem(hostId:string,hostName:string,phase:string,accounts:any[]|undefined,
 onChecked:()=>void,report:((hostId:string,message:string)=>void)|undefined){
 const checked=useRef(new Set<string>());
 const unknown=accounts?.some(account=>account.logged_in==null);
 const message=placeProblem(hostName,phase,accounts||[]);
 // Probe unknown sign-in status once per host. The refreshed probe supplies the notification text.
 useEffect(()=>{
  if(phase!=='ready'||!unknown||checked.current.has(hostId))return;
  checked.current.add(hostId);
  void api('/api/hosts/accounts',{id:hostId,action:'refresh'},AbortSignal.timeout(150_000)).catch(()=>{}).then(onChecked);
 },[phase,unknown,hostId]);
 useEffect(()=>{
  if(phase==='unavailable'||(phase==='ready'&&(message||accounts&&!unknown)))report?.(hostId,message);
 },[phase,hostId,message,accounts,unknown,report]);
}
