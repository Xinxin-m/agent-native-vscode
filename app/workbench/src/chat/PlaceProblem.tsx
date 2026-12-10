import {useEffect,useRef} from 'react';
import {api} from '../api/client';
import {placeProblem} from '../navigation/accountRows';

/** One line in the composer strip when the chosen remote place needs attention; the fix lives in the Accounts window. */
export function PlaceProblem({hostId,hostName,phase,accounts,onChecked,onFix}:{hostId:string;hostName:string;phase:string;accounts:any[];onChecked:()=>void;onFix:()=>void}){
 const checked=useRef(false);
 // Sign-in status is unknown until the connector asks each account, so ask once per connection.
 useEffect(()=>{
  if(phase!=='ready'||checked.current||!accounts.some(a=>a.logged_in==null))return;
  checked.current=true;
  void api('/api/hosts/accounts',{id:hostId,action:'refresh'},AbortSignal.timeout(150_000)).catch(()=>{}).then(onChecked);
 },[phase,accounts,hostId]);
 const problem=placeProblem(hostName,phase,accounts);
 if(!problem)return null;
 return <span className="chat-place-problem" role="status"><span title={problem}>{problem}</span><button type="button" className="chat-link-button" onClick={onFix}>Fix in Accounts</button></span>;
}
