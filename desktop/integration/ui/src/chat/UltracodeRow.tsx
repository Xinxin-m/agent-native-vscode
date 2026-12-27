import {RemoteSwitch} from '../ui/RemoteSwitch';

/** As in Claude Code: a switch for this chat that works with any thinking level and leaves the level unchanged. Claude only. */
export function UltracodeRow({on,disabled,onToggle}:{on:boolean;disabled:boolean;onToggle:()=>void}){
 const label=on?'Turn off Ultracode':'Turn on Ultracode';
 return <div className="chat-picker-effort chat-picker-remote">
  <span title="Claude plans the work and runs teams of agents for bigger tasks">Ultracode</span>
  <div className="chat-remote-control">
   <RemoteSwitch on={on} pending={false} disabled={disabled} label={label} title={label} onToggle={onToggle}/>
   {on&&<span className="chat-remote-note" role="status">Teams of agents. Uses much more of your plan.</span>}
  </div>
 </div>;
}
