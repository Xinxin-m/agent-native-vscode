import type {Permission} from './permissions';

/** What the agent may do without asking, for this chat. An empty value follows Settings. */
export function PermissionRow({choices,value,note,disabled,onChange}:{choices:Permission[];value:string;note?:string;disabled:boolean;onChange:(value:string)=>void}){
 const hint=choices.find(choice=>choice.id===value)?.hint||'Follows Settings > Agents.';
 return <>
  <label>Permissions<select value={value} title={hint} disabled={disabled} onChange={event=>onChange(event.target.value)}>
   {!value&&<option value="">Default</option>}
   {choices.map(choice=><option key={choice.id} value={choice.id}>{choice.name}</option>)}
  </select></label>
  <small className="chat-picker-hint" role="status">{hint}{note?' '+note:''}</small>
 </>;
}
