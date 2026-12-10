import {useId} from 'react';
import {RemoteSwitch} from '../ui/RemoteSwitch';

type Remote={status?:string;session_url?:string;error?:string};

/** Claude Remote Control in the picker strip: the Remote label, the switch, then the attached account or the live state. */
export function RemoteControlRow({remote,account,afterReply,disabled,native,onToggle,onOpen}:{remote:Remote;account:{label:string;title:string};afterReply:boolean;disabled:boolean;native?:boolean;onToggle:()=>void;onOpen:(url:string)=>void}){
 const id=useId(),status=remote.status||'disconnected';
 const pending=status==='connecting'||status==='disconnecting';
 const on=status==='connected'||status==='connecting'||afterReply;
 const note=status==='connecting'?'Connecting…':status==='disconnecting'?'Disconnecting…':afterReply?'Connects after the first reply':status==='error'?remote.error||'Remote Control failed':status==='connected'?'On · '+account.label:'';
 const label=on?'Turn off Remote Control':'Turn on Remote Control';
 return <div className="chat-picker-effort chat-picker-remote">
  <span id={id} title="Claude Remote Control: continue this chat from claude.ai or the Claude app">Remote</span>
  <div className="chat-remote-control">
   <RemoteSwitch on={on} pending={pending} disabled={disabled||native} label={label} title={native?'Started outside Library. Turn it off in that session.':label} onToggle={onToggle}/>
   {note&&<span className="chat-remote-note" role="status" title={status==='connected'?account.title:undefined}>{note}</span>}
   {status==='connected'&&remote.session_url&&<button type="button" className="chat-link-button" onClick={()=>onOpen(remote.session_url!)}>Open in Claude</button>}
  </div>
 </div>;
}
